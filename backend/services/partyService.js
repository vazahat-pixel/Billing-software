const Party = require('../models/Party');
// JSM Account Master text fields kept as entered (no business logic).
const JSM_EXTRA_FIELDS = ['alias', 'address2', 'address3', 'pincode', 'brokerId', 'transport', 'salesMan', 'areaName', 'haste', 'expCity', 'hsnCode', 'dob', 'msmeYear', 'ref1', 'ref2', 'ref3', 'ref4', 'factoryAddress1', 'factoryAddress2', 'factoryCity', 'factoryMobile'];

const LedgerMaster = require('../models/LedgerMaster');

/** Trim/normalize party bank rows and drop any without a bank name. */
function sanitizeBanks(banks) {
  if (!Array.isArray(banks)) return [];
  return banks
    .map((b) => ({
      name: String(b?.name || b?.bankName || '').trim().toUpperCase(),
      accountNo: String(b?.accountNo || '').trim(),
      ifsc: String(b?.ifsc || '').trim().toUpperCase(),
    }))
    .filter((b) => b.name);
}

class PartyService {
  async createParty(partyData, options = {}) {
    const name = (partyData.name || '').trim();
    if (!name) {
      throw new Error('Party name is required.');
    }

    let type = partyData.type || 'Customer';
    if (partyData.group) {
      const g = partyData.group.toUpperCase();
      // 'CREDITORS FOR BROKERAGE' is the broker head: BROKER is checked before CREDITOR (as the JSM import does)
      if (g.includes('BROKER')) type = 'Broker';
      else if (g.includes('CREDITOR')) type = 'Supplier';
      else if (g.includes('DEBTOR')) type = 'Customer';
      else if (g.includes('JOB') || g.includes('WORKER')) type = 'Job Worker';
      else if (g.includes('TRANSPORT')) type = 'Transport';
      else if (g.includes('EMPLOYEE')) type = 'Employee';
      else if (g.includes('SALESMAN') || g.includes('SALES')) type = 'Salesman';
      else if (g.includes('AGENT')) type = 'Agent';
    }

    const highest = await Party.findOne({ companyId: partyData.companyId }).sort({ accd: -1 });
    const nextAccd = highest && typeof highest.accd === 'number' ? highest.accd + 1 : 1001;

    let targetAccd = partyData.accd !== undefined ? Number(partyData.accd) : nextAccd;
    if (partyData.accd !== undefined) {
      const existingAccd = await Party.findOne({ companyId: partyData.companyId, accd: targetAccd });
      if (existingAccd) targetAccd = nextAccd;
    }

    const normalized = {
      name,
      type,
      accd: targetAccd,
      gstin: partyData.gstin || '',
      pan: partyData.pan || '',
      mobile: partyData.mobile || '',
      email: partyData.email || '',
      address: partyData.address || '',
      city: partyData.city || partyData.station || '',
      state: partyData.state || '',
      creditLimit: Number(partyData.creditLimit || 0),
      openingBalance: Number(partyData.openingBalance || 0),
      openingBalanceType: partyData.openingBalanceType || 'Dr',
      companyId: partyData.companyId,
      mainGroup: !!partyData.mainGroup,
      mainGroupId: partyData.mainGroupId || '',
      phoneO: partyData.phoneO || '',
      phoneR: partyData.phoneR || '',
      contactPerson: partyData.contactPerson || '',
      tinCstNo: partyData.tinCstNo || '',
      tinGstNo: partyData.tinGstNo || '',
      status: partyData.status || 'Active',
      updateInAllFirm: partyData.updateInAllFirm || 'Y',
      updateInAllYear: partyData.updateInAllYear || 'N',
      aadharNo: partyData.aadharNo || '',
      stateCode: (() => {
        const { stateCodeFromGstin } = require('../utils/gstDetermination');
        return partyData.stateCode || stateCodeFromGstin(partyData.gstin) || '';
      })(),
      stateName: (() => {
        const { stateCodeFromGstin, stateNameFromCode } = require('../utils/gstDetermination');
        const code = partyData.stateCode || stateCodeFromGstin(partyData.gstin) || '';
        return partyData.stateName || (code ? `${code}-${stateNameFromCode(code)}` : '') || '';
      })(),
      gstType: partyData.gstType || 'INVOICE (IN STATE)',
      udyamAadhar: partyData.udyamAadhar || '',
      msmeType: partyData.msmeType || 'None',
      dueDays: Number(partyData.dueDays || 0),
      rdRate: Number(partyData.rdRate || 0),
      disc1: Number(partyData.disc1 || 0),
      disc2: Number(partyData.disc2 || 0),
      addPer: Number(partyData.addPer || 0),
      dharaPer: Number(partyData.dharaPer || partyData.dharaPercent || 0),
      intPer: Number(partyData.intPer || 0),
      commi: Number(partyData.commi || 0),
      maxLevel: Number(partyData.maxLevel || 0),
      minLevel: Number(partyData.minLevel || 0),
      tdsPer: Number(partyData.tdsPer || 0),
      tdsSection: String(partyData.tdsSection || '').trim(),
      tcsPer: Number(partyData.tcsPer || 0),
      paymentTermsId: partyData.paymentTermsId || null,
      isFavorite: !!partyData.isFavorite,
      banks: sanitizeBanks(partyData.banks),
      group: String(partyData.group || '').trim().toUpperCase(),
      ...Object.fromEntries(JSM_EXTRA_FIELDS.map((f) => [f, String(partyData[f] ?? '').trim()])),
      eCommerce: !!partyData.eCommerce,
    };

    const existing = await Party.findOne({
      name: normalized.name,
      companyId: normalized.companyId
    });

    if (existing) {
      throw new Error('Party with this name already exists in your company.');
    }

    const party = new Party(normalized);
    const saved = await party.save();

    // Sync opening to LedgerMaster when opening amount present
    if (saved.openingBalance) {
      await this.syncOpeningToLedger(saved);
    }

    const isHybridDesktop =
      String(process.env.DESKTOP_HYBRID || '').toLowerCase() === 'true' &&
      String(process.env.DESKTOP_LOCAL || '').toLowerCase() === 'true';
    if (isHybridDesktop && options.enqueueOutbox !== false && !options.fromSync) {
      try {
        const crypto = require('crypto');
        const syncOutboxService = require('./syncOutboxService');
        const opId = options.operationId || crypto.randomUUID();
        const payload = saved.toObject ? saved.toObject() : { ...saved };
        await syncOutboxService.enqueue({
          operationId: opId,
          companyId: saved.companyId,
          userId: options.userId || null,
          deviceId: options.deviceId || '',
          entityType: 'party',
          entityId: saved._id,
          operationType: 'create',
          payload: { ...payload, operationId: opId },
        });
      } catch (outboxErr) {
        console.warn('Sync outbox enqueue after party create:', outboxErr.message);
      }
    }

    return saved;
  }

  /**
   * Keep Party.openingBalance and linked LedgerMaster in lockstep (Sprint 2.1).
   */
  async syncOpeningToLedger(party) {
    if (!party?._id || !party.companyId) return null;
    let ledger = await LedgerMaster.findOne({
      companyId: party.companyId,
      linkedPartyId: party._id,
    });

    const isCreditor = ['Supplier', 'Both', 'Job Worker', 'Broker', 'Transport', 'Agent'].includes(party.type);
    const group = isCreditor ? 'Liabilities' : 'Assets';
    const subGroup = isCreditor ? 'Sundry Creditors' : 'Sundry Debtors';
    const openingBalance = Number(party.openingBalance || 0);
    const openingBalanceType = party.openingBalanceType || (isCreditor ? 'Cr' : 'Dr');

    if (!ledger) {
      ledger = await LedgerMaster.create({
        companyId: party.companyId,
        name: party.name,
        group,
        subGroup,
        linkedPartyId: party._id,
        openingBalance,
        openingBalanceType,
      });
    } else {
      ledger.name = party.name;
      ledger.openingBalance = openingBalance;
      ledger.openingBalanceType = openingBalanceType;
      await ledger.save();
    }
    return ledger;
  }

  async getParties(companyId, { type, favorites, page, limit } = {}) {
    const filter = { companyId };
    if (type) filter.type = type;
    if (favorites) filter.isFavorite = true;
    const q = Party.find(filter).sort({ name: 1 }).lean();
    const lim = limit != null ? Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500) : null;
    if (lim != null) {
      const p = Math.max(parseInt(page, 10) || 1, 1);
      const [items, total] = await Promise.all([
        q.skip((p - 1) * lim).limit(lim).lean(),
        Party.countDocuments(filter),
      ]);
      return { items, total, page: p, limit: lim };
    }
    return await q;
  }

  async searchParties(query, companyId) {
    const filter = { companyId };
    if (query) {
      filter.$or = [
        { name: { $regex: query, $options: 'i' } },
        { gstin: { $regex: query, $options: 'i' } },
        { mobile: { $regex: query, $options: 'i' } }
      ];
    }
    return await Party.find(filter).limit(10).sort({ lastUsedAt: -1, name: 1 });
  }

  async getPartyById(id, companyId) {
    return await Party.findOne({ _id: id, companyId });
  }

  async updateParty(id, companyId, updateData, options = {}) {
    const allowed = [
      'name', 'type', 'gstin', 'pan', 'mobile', 'email', 'address', 'city', 'state',
      'creditLimit', 'openingBalance', 'openingBalanceType', 'station', 'group',
      'accd', 'mainGroup', 'mainGroupId', 'phoneO', 'phoneR', 'contactPerson',
      'tinCstNo', 'tinGstNo', 'status', 'updateInAllFirm', 'updateInAllYear',
      'aadharNo', 'stateCode', 'stateName', 'gstType', 'udyamAadhar', 'msmeType',
      'dueDays', 'rdRate', 'disc1', 'disc2', 'addPer', 'dharaPer', 'intPer', 'commi',
      'maxLevel', 'minLevel', 'tdsPer', 'tdsSection', 'tcsPer', 'paymentTermsId', 'isFavorite', 'lastUsedAt',
      'banks', ...JSM_EXTRA_FIELDS, 'eCommerce'
    ];
    const patch = {};
    allowed.forEach((key) => {
      if (updateData[key] !== undefined) patch[key] = updateData[key];
    });
    if (patch.banks !== undefined) patch.banks = sanitizeBanks(patch.banks);
    if (patch.station && !patch.city) patch.city = patch.station;
    if (patch.group && !patch.type) {
      const g = String(patch.group).toUpperCase();
      if (g.includes('BROKER')) patch.type = 'Broker';
      else if (g.includes('CREDITOR')) patch.type = 'Supplier';
      else if (g.includes('JOB') || g.includes('WORKER')) patch.type = 'Job Worker';
      else if (g.includes('TRANSPORT')) patch.type = 'Transport';
      else patch.type = 'Customer';
    }
    if (patch.openingBalance !== undefined) patch.openingBalance = Number(patch.openingBalance);

    const party = await Party.findOneAndUpdate(
      { _id: id, companyId },
      patch,
      { new: true, runValidators: true }
    );
    if (!party) return null;

    if (
      patch.openingBalance !== undefined ||
      patch.openingBalanceType !== undefined ||
      patch.name !== undefined ||
      patch.type !== undefined
    ) {
      await this.syncOpeningToLedger(party);
    }

    const isHybridDesktop =
      String(process.env.DESKTOP_HYBRID || '').toLowerCase() === 'true' &&
      String(process.env.DESKTOP_LOCAL || '').toLowerCase() === 'true';
    if (isHybridDesktop && options.enqueueOutbox !== false && !options.fromSync) {
      try {
        const crypto = require('crypto');
        const syncOutboxService = require('./syncOutboxService');
        const opId = options.operationId || crypto.randomUUID();
        const payload = party.toObject ? party.toObject() : { ...party };
        await syncOutboxService.enqueue({
          operationId: opId,
          companyId: party.companyId,
          userId: options.userId || null,
          deviceId: options.deviceId || '',
          entityType: 'party',
          entityId: party._id,
          operationType: 'update',
          payload: { ...payload, operationId: opId },
        });
      } catch (outboxErr) {
        console.warn('Sync outbox enqueue after party update:', outboxErr.message);
      }
    }

    return party;
  }

  async deleteParty(id, companyId) {
    return await Party.findOneAndUpdate(
      { _id: id, companyId },
      { isDeleted: true, deletedAt: new Date(), status: 'Inactive' },
      { new: true }
    );
  }
}

module.exports = new PartyService();

