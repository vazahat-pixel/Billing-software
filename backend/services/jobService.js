const mongoose = require('mongoose');
const { withTransaction } = require('../utils/withTransaction');
const Job = require('../models/Job');
const InventoryLot = require('../models/InventoryLot');
const ProcessChainTemplate = require('../models/ProcessChainTemplate');
const ItemProcessMapping = require('../models/ItemProcessMapping');
const AppError = require('../utils/AppError');
const { applyLotMovement, loadLotForUpdate } = require('../utils/inventoryStockHelper');

function buildStepsFromTemplate(template, issueQty) {
  return (template.processSteps || [])
    .sort((a, b) => a.sequence - b.sequence)
    .map((s, idx) => ({
      sequence: s.sequence,
      processId: s.processId || null,
      processName: s.processName,
      status: idx === 0 ? 'In-Process' : 'Pending',
      startedAt: idx === 0 ? new Date() : null,
      issueQty: idx === 0 ? issueQty : 0,
    }));
}

async function resolveOutputItemId(companyId, inputItemId, processName, explicitOutputItemId) {
  if (explicitOutputItemId) return explicitOutputItemId;
  const mapping = await ItemProcessMapping.findOne({
    companyId,
    inputItemId,
    processName,
  }).lean();
  return mapping?.outputItemId || null;
}

/**
 * JSM Mill Receipt line details kept on the job: Final.Mts, Gry.Kgs, Rec.Kgs (added up across
 * partial receipts), job amount basis (P/Q/K), PerKgs and Description 1/2 (latest receipt).
 */
function applyReceiptDetail(job, data, { cumulative }) {
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const add = (field, v) => {
    if (v == null || v === '') return;
    job[field] = Number(((cumulative ? num(job[field]) : 0) + num(v)).toFixed(4));
  };
  add('receivedFinalQty', data.receivedFinalQty);
  add('receivedGreyKgs', data.receivedGreyKgs);
  add('receivedKgs', data.receivedKgs);
  if (['Q', 'P', 'K', 'G', 'F'].includes(data.jobUnit)) job.jobUnit = data.jobUnit;
  if (data.perKgs != null && data.perKgs !== '') job.perKgs = num(data.perKgs);
  if (data.receiveDesc1 != null) job.receiveDesc1 = String(data.receiveDesc1).trim();
  if (data.receiveDesc2 != null) job.receiveDesc2 = String(data.receiveDesc2).trim();
}

function computeWastageSplit(issueQty, receivedQty, tolerancePct) {
  const wastage = Math.max(0, Number((issueQty - receivedQty).toFixed(4)));
  const toleranceQty = Number(((issueQty * (tolerancePct || 0)) / 100).toFixed(4));
  const abnormalWastage = Math.max(0, Number((wastage - toleranceQty).toFixed(4)));
  const normalShrinkage = Number((wastage - abnormalWastage).toFixed(4));
  return { wastage, normalShrinkage, abnormalWastage, toleranceQty };
}

/** Keep the TDS the Receive screen deducted (only when the screen sent it, so older callers are unchanged). */
function applyReceiveTds(job, data) {
  if (data.tdsAmount == null && data.tdsPercent == null && data.tdsBase == null) return;
  const n = (v) => Math.max(0, Number(v) || 0);
  job.receiveTdsBase = Number(n(data.tdsBase).toFixed(2));
  job.receiveTdsPercent = n(data.tdsPercent);
  job.receiveTdsAmount = Number(n(data.tdsAmount).toFixed(2));
}

class JobService {
  async issueToJob(issueData, options = {}) {
    return withTransaction(async (session) => {
      const { lotId, issueQty, issuePcs, companyId, chainTemplateId } = issueData;

      const operationId = String(options.operationId || issueData.operationId || '').trim() || null;
      const isHybridDesktop =
        String(process.env.DESKTOP_HYBRID || '').toLowerCase() === 'true' &&
        String(process.env.DESKTOP_LOCAL || '').toLowerCase() === 'true';

      // Idempotent retry: return existing job for same operationId (hybrid)
      if (operationId) {
        const existingByOp = await Job.findOne({ companyId, operationId }).session(session);
        if (existingByOp) {
          return existingByOp;
        }
      }
      if (operationId) issueData.operationId = operationId;

      const voucherSeriesService = require('./voucherSeriesService');
      issueData.jobCardNo = await voucherSeriesService.reserveNumber(
        companyId,
        'job',
        issueData.jobCardNo || issueData.challanNo,
        session
      );
      if (!issueData.challanNo) {
        issueData.challanNo = issueData.jobCardNo;
      }

      if (issueData.jobCardNo && issueData.jobCardNo !== 'AUTO') {
        const existingJob = await Job.findOne({ jobCardNo: issueData.jobCardNo, companyId }).session(session);
        if (existingJob) {
          throw AppError.badRequest(`Challan number "${issueData.jobCardNo}" is already occupied. Please use a different challan number.`);
        }
      }

      const lot = await loadLotForUpdate(session, lotId, companyId);

      if (chainTemplateId) {
        const template = await ProcessChainTemplate.findOne({ _id: chainTemplateId, companyId }).session(session);
        if (!template) throw AppError.notFound('Process chain template not found');
        issueData.steps = buildStepsFromTemplate(template, issueQty);
        issueData.chainTemplateId = chainTemplateId;
        issueData.currentStepIndex = 0;
        issueData.processType = issueData.steps[0]?.processName || issueData.processType;
        issueData.processId = issueData.steps[0]?.processId || null;
        issueData.toleranceWastagePct =
          template.processSteps[0]?.defaultTolerancePct ?? issueData.toleranceWastagePct ?? 3;
      } else if (issueData.steps?.length) {
        issueData.steps = issueData.steps.map((s, idx) => ({
          ...s,
          status: idx === 0 ? 'In-Process' : s.status || 'Pending',
          startedAt: idx === 0 ? new Date() : s.startedAt || null,
          issueQty: idx === 0 ? issueQty : s.issueQty || 0,
        }));
        issueData.currentStepIndex = 0;
      }

      if (issueData.outputItemId == null && lot.itemId) {
        issueData.outputItemId = await resolveOutputItemId(
          companyId,
          lot.itemId,
          issueData.processType,
          null
        );
      }

      // Normalize textile / process-charge form fields
      if (issueData.date && !issueData.issueDate) {
        issueData.issueDate = new Date(issueData.date);
      }
      if (issueData.jobRate != null && issueData.processCharges == null) {
        issueData.processCharges = Number(issueData.jobRate) || 0;
      }
      if (issueData.chargesRate != null && !issueData.jobRate) {
        issueData.jobRate = Number(issueData.chargesRate) || 0;
        if (!issueData.processCharges) issueData.processCharges = issueData.jobRate;
      }
      if (issueData.remarks && !issueData.remark) {
        issueData.remark = issueData.remarks;
      }

      const job = new Job(issueData);
      await job.save({ session });

      await applyLotMovement({
        session,
        lot,
        companyId,
        deltaMts: -issueQty,
        deltaPcs: -(issuePcs || 0),
        type: 'ISSUE',
        referenceId: job._id,
        idempotencyKey: `ISSUE:${job._id}:${lot._id}`,
        remarks: `Job Issued: ${job.jobCardNo}`,
      });

      // Ledger: Stock -> Job Work In Progress (mill issue track)
      const accountingService = require('./accountingService');
      await accountingService.onJobIssuePost(job, lot, session);

      // Hybrid desktop: durable outbox for central sync (after commit, non-blocking)
      if (isHybridDesktop && options.enqueueOutbox !== false && !options.fromSync) {
        try {
          const crypto = require('crypto');
          const syncOutboxService = require('./syncOutboxService');
          const opId = operationId || crypto.randomUUID();
          if (!job.operationId) {
            job.operationId = opId;
            await job.save({ session });
          }
          const payload = job.toObject ? job.toObject() : { ...job };
          await syncOutboxService.enqueue({
            operationId: opId,
            companyId,
            userId: issueData.createdBy || options.userId || null,
            deviceId: options.deviceId || issueData.deviceId || '',
            installationId: options.installationId || '',
            entityType: 'job_issue',
            entityId: job._id,
            operationType: 'create',
            payload: { ...payload, operationId: opId },
            session,
          });
        } catch (outboxErr) {
          console.warn('Sync outbox enqueue after job issue:', outboxErr.message);
        }
      }

      return job;
    });
  }

  /**
   * Receive material back from a job worker. Supports MULTIPLE partial receives against
   * the same job: each call is one tranche, added on top of whatever was already banked
   * (job.receivedQty/receivedPcs are cumulative). The job only becomes 'Received' when
   * the CALLER explicitly says this tranche is the last one (receiveData.isFinal) — it is
   * never inferred from quantity, because real job-work almost never returns 100% of the
   * issued material (shrinkage/wastage is normal), so "received >= issued" would rarely
   * fire. isFinal defaults to true, so any existing caller that doesn't send it keeps
   * today's exact one-call-and-done behaviour.
   *
   * Financial postings are split deliberately:
   *   - job-work CHARGES/GST post every tranche (this tranche's own amount only) — a
   *     worker is commonly paid incrementally as goods come back.
   *   - stock VALUATION (WIP -> Stock) and wastage post ONLY on the final tranche.
   *     accountingService.onJobReceiveStockPost values that entry off job.issueQty (the
   *     full original amount), not whatever is passed as receivedQty — by design, so one
   *     posting clears the WIP the issue created. Calling it once, at closure, reproduces
   *     that exactly; calling it per tranche would re-post the full value every time.
   * Physical stock quantity (applyLotMovement) is always per tranche — inventory that
   * has genuinely arrived should be immediately available, closure or not.
   *
   * Configurable multi-step process chains (job.steps.length > 0) are a different,
   * separate feature (advanceStep/performQc already model "one step at a time") — for
   * those, a receive still completes the current step in one shot, exactly as before.
   */
  async receiveFromJob(receiveData, options = {}) {
    return withTransaction(async (session) => {
      const { jobId, companyId, billGpNo } = receiveData;
      const trancheQty = Number(receiveData.receivedQty || 0);
      const tranchePcs = Number(receiveData.receivedPcs || 0);

      const operationId = String(options.operationId || receiveData.operationId || '').trim() || null;
      const isHybridDesktop =
        String(process.env.DESKTOP_HYBRID || '').toLowerCase() === 'true' &&
        String(process.env.DESKTOP_LOCAL || '').toLowerCase() === 'true';

      // Idempotent retry: if a receive with this operationId already completed, return it
      if (operationId) {
        const targetOpId = operationId.startsWith('RECV:') ? operationId : `RECV:${operationId}`;
        const SyncOutbox = require('../models/SyncOutbox');
        const ProcessedOperation = require('../models/ProcessedOperation');
        // One after another: queries sharing a transaction session must not run in parallel
        // (MongoDB: "Given transaction number N ... does not match any in-progress transactions").
        const existingOutbox = await SyncOutbox.findOne({ companyId, operationId: { $in: [operationId, targetOpId] } }).session(session);
        const existingProc = await ProcessedOperation.findOne({ companyId, operationId: { $in: [operationId, targetOpId] } }).session(session);
        const existingByLast = await Job.findOne({ companyId, lastReceiveOperationId: targetOpId }).session(session);
        if (existingOutbox || existingProc || existingByLast) {
          const target = existingByLast || (jobId ? await Job.findOne({ _id: jobId, companyId }).session(session) : null);
          if (target) {
            return { job: target, duplicate: true };
          }
        }
      }

      const job = await Job.findOne({ _id: jobId, companyId }).session(session);
      if (!job) throw AppError.notFound('Job record not found');
      if (job.status === 'Cancelled') throw AppError.badRequest('Cannot receive against a cancelled job');

      const isChainJob = Array.isArray(job.steps) && job.steps.length > 0;
      const previouslyReceivedGrey = isChainJob ? 0 : Number(job.receivedGreyQty ?? job.receivedQty ?? 0);
      const previouslyReceivedGreyPcs = isChainJob ? 0 : Number(job.receivedGreyPcs ?? job.receivedPcs ?? 0);
      const pendingQtyCheck = Number((Number(job.issueQty || 0) - previouslyReceivedGrey).toFixed(4));
      const pendingPcsCheck = Number(job.issuePcs || 0) - previouslyReceivedGreyPcs;

      if (job.status === 'Received' && pendingQtyCheck <= 0.001 && pendingPcsCheck <= 0) {
        throw AppError.badRequest('This job has already been fully received');
      }

      if (billGpNo) {
        const cleanBill = String(billGpNo).trim();
        const incomingSerial = receiveData.serialNo ? String(receiveData.serialNo).trim() : null;
        const existingReceipt = await Job.findOne({
          billGpNo: cleanBill,
          companyId,
          status: { $in: ['Received', 'Partial'] },
          _id: { $ne: job._id },
        }).session(session);

        if (existingReceipt) {
          const existingSerial = existingReceipt.serialNo ? String(existingReceipt.serialNo).trim() : null;
          if (incomingSerial && existingSerial && incomingSerial !== existingSerial) {
            throw AppError.badRequest(`Duplicate Bill/GP No. "${cleanBill}" is already used in receipt #${existingSerial}. Duplicate save is not allowed.`);
          }
          if (String(existingReceipt.workerId) !== String(job.workerId)) {
            throw AppError.badRequest(`Bill/GP No. "${cleanBill}" is already used for a different Job Party. Please use a unique one.`);
          }
        }
      }

      if (trancheQty < 0) throw AppError.badRequest('Received quantity cannot be negative');

      const previouslyReceivedQty = isChainJob ? 0 : Number(job.receivedQty || 0);
      const previouslyReceivedPcs = isChainJob ? 0 : Number(job.receivedPcs || 0);

      // JSM Mill Receipt: the challan balance is counted in GREY returned (Grey.Mts / G.Pcs);
      // finish (receivedQty) is the output that goes to stock. A caller that sends no grey keeps
      // the old behaviour exactly (grey = finish).
      const has = (v) => v != null && v !== '' && Number.isFinite(Number(v));
      const trancheGrey = has(receiveData.receivedGreyQty) ? Math.max(0, Number(receiveData.receivedGreyQty)) : trancheQty;
      const trancheGreyPcs = has(receiveData.receivedGreyPcs) ? Math.max(0, Number(receiveData.receivedGreyPcs)) : tranchePcs;
      const pendingQty = Number((Number(job.issueQty || 0) - previouslyReceivedGrey).toFixed(4));

      if (!isChainJob && trancheGrey > pendingQty + 0.0001) {
        throw AppError.badRequest(
          `Received grey quantity (${trancheGrey}) cannot exceed the pending balance (${pendingQty})` +
          (previouslyReceivedGrey > 0
            ? ` — ${previouslyReceivedGrey} of ${job.issueQty} already received against this job`
            : ` (issued quantity ${job.issueQty})`)
        );
      }

      const cumulativeReceivedQty = isChainJob
        ? trancheQty
        : Number((previouslyReceivedQty + trancheQty).toFixed(4));
      const cumulativeReceivedPcs = isChainJob ? tranchePcs : previouslyReceivedPcs + tranchePcs;
      const cumulativeGrey = isChainJob ? trancheGrey : Number((previouslyReceivedGrey + trancheGrey).toFixed(4));
      const cumulativeGreyPcs = isChainJob ? trancheGreyPcs : previouslyReceivedGreyPcs + trancheGreyPcs;

      const remainingGrey = Math.max(0, Number((Number(job.issueQty || 0) - cumulativeGrey).toFixed(4)));
      const remainingPcs = Math.max(0, Number(job.issuePcs || 0) - cumulativeGreyPcs);
      const isBalanceZero = remainingGrey <= 0.05 && remainingPcs <= 0;
      const isFinal = isChainJob || (receiveData.isFinal === false ? false : (receiveData.isFinal === true ? true : isBalanceZero));
      const openStep = job.steps?.length
        ? job.steps.find((s) => ['In-Process', 'QC-Pending', 'QC-Pass'].includes(s.status))
        : null;
      if (openStep && openStep.status === 'QC-Pending') {
        throw AppError.badRequest('QC pending — complete QC before receive');
      }

      const originalLot = await InventoryLot.findById(job.lotId)
        .populate({ path: 'purchaseId', select: 'taxableAmount' })
        .session(session);
      if (!originalLot) throw AppError.notFound('Source lot not found');

      const outputItemId =
        receiveData.outputItemId ||
        job.outputItemId ||
        (await resolveOutputItemId(companyId, originalLot.itemId, job.processType, null)) ||
        originalLot.itemId;

      let greyCostPerMtr = Number(originalLot.rate || 0);
      if (!greyCostPerMtr && originalLot.purchaseId && originalLot.totalMtrs > 0) {
        greyCostPerMtr = parseFloat(originalLot.purchaseId.taxableAmount || 0) / originalLot.totalMtrs;
      }
      if (!greyCostPerMtr) greyCostPerMtr = 100;

      // This tranche's own job-work charges — never the job's running cumulative total,
      // or every subsequent tranche would re-post everything already booked by earlier
      // ones. Falls back to this tranche's share at the agreed per-unit job rate.
      const charges = parseFloat(receiveData.charges) || Number(((job.jobRate || 0) * trancheQty).toFixed(2)) || 0;
      // Prefer server-side GST from rate (item / payload). Fall back to client amount
      // only when no rate is available — never invent a different tax engine for jobs.
      let gstRate = Number(receiveData.gstRate ?? receiveData.gstPercent ?? 0);
      if (!(gstRate > 0) && outputItemId) {
        try {
          const Item = require('../models/Item');
          const it = await Item.findById(outputItemId).select('gstRate').session(session).lean();
          gstRate = Number(it?.gstRate || 0);
        } catch { /* keep 0 */ }
      }
      const gstAmount = gstRate > 0
        ? Number(((charges * gstRate) / 100).toFixed(2))
        : (parseFloat(receiveData.gstAmount) || 0);
      // Material cost is the grey consumed, spread over the finished metres it became.
      const greyMaterialCost = greyCostPerMtr * trancheGrey;
      const trancheFinishedRate =
        trancheQty > 0
          ? Number(((greyMaterialCost + charges) / trancheQty).toFixed(4))
          : greyCostPerMtr;

      // Wastage is only meaningful once the job is actually closing — computed against
      // whatever ends up NOT received (issueQty - cumulativeReceivedQty at closure).
      let wastage = 0;
      let abnormalWastage = 0;
      if (isFinal) {
        const tolerancePct = job.toleranceWastagePct ?? 3;
        // Wastage = grey not returned. Process shrinkage (grey -> finish) is not a loss (JSM Shtg%).
        ({ wastage, abnormalWastage } = computeWastageSplit(job.issueQty, cumulativeGrey, tolerancePct));
      }

      job.receivedQty = cumulativeReceivedQty;
      job.receivedPcs = cumulativeReceivedPcs;
      job.receivedGreyQty = cumulativeGrey;
      job.receivedGreyPcs = cumulativeGreyPcs;
      job.wastage = wastage;
      applyReceiptDetail(job, receiveData, { cumulative: !isChainJob && previouslyReceivedQty > 0 });
      // issueToJob seeds job.processCharges with the raw per-unit jobRate as a
      // placeholder (not a total) when no explicit processCharges is given at issue time
      // — safe to overwrite under the old flat-assignment design, but this is now a
      // running total, so that placeholder must never be added onto. Only trust the
      // existing value as a real baseline once a receive tranche has actually written it
      // (previouslyReceivedQty > 0); the very first tranche always starts from zero.
      const chargesBase = previouslyReceivedQty > 0 ? Number(job.processCharges || 0) : 0;
      const gstBase = previouslyReceivedQty > 0 ? Number(job.processGstAmount || 0) : 0;
      job.processCharges = Number((chargesBase + charges).toFixed(2));
      job.processGstAmount = Number((gstBase + gstAmount).toFixed(2));
      const preRound = job.processCharges + job.processGstAmount;
      // Job Receive sends the bill's own round off (JSM ROUND_OFF, on the bill's first line, 0 on the rest)
      const billPosting = receiveData.postBillFooter === true;
      job.roundOff = billPosting
        ? Number(((previouslyReceivedQty > 0 ? Number(job.roundOff || 0) : 0) + (Number(receiveData.roundOff) || 0)).toFixed(2))
        : Number((Math.round(preRound) - preRound).toFixed(2));
      if (billPosting && receiveData.billFooter && typeof receiveData.billFooter === 'object') job.billFooter = receiveData.billFooter;
      job.status = isFinal ? 'Received' : 'Partial';
      // the receipt's own date as typed on the form (it was always today, whatever the bill said)
      const typedDate = receiveData.receiveDate ? new Date(receiveData.receiveDate) : null;
      job.receiveDate = typedDate && !Number.isNaN(typedDate.getTime()) ? typedDate : new Date();
      job.billGpNo = billGpNo || job.billGpNo || '';
      if (receiveData.billType) job.billType = String(receiveData.billType);
      applyReceiveTds(job, receiveData);
      if (receiveData.serialNo) job.serialNo = String(receiveData.serialNo).trim();

      if (isChainJob) {
        const idx = job.currentStepIndex ?? 0;
        if (job.steps[idx]) {
          job.steps[idx].receivedQty = trancheQty;
          job.steps[idx].wastage = wastage;
          job.steps[idx].charges = charges;
          job.steps[idx].status = 'Completed';
          job.steps[idx].completedAt = new Date();
        }
      }

      await job.save({ session });

      const processHistoryEntry = {
        jobId: job._id,
        jobCardNo: job.jobCardNo,
        processName: job.processType,
        workerId: job.workerId,
        issueQty: job.issueQty,
        receivedQty: trancheQty,
        wastage,
        charges,
        completedAt: job.receiveDate,
      };

      // Grow the SAME finished lot across tranches instead of fragmenting stock into one
      // lot per partial receive.
      let finishedLot = job.finishedLotId
        ? await InventoryLot.findById(job.finishedLotId).session(session)
        : null;

      if (!finishedLot) {
        const inheritedHistory = (originalLot.processHistory || []).map((h) => ({ ...h }));
        inheritedHistory.push(processHistoryEntry);
        [finishedLot] = await InventoryLot.create(
          [
            {
              lotId: `${originalLot.lotId}-FIN-${Date.now()}`,
              itemId: outputItemId,
              purchaseId: originalLot.purchaseId?._id || originalLot.purchaseId || null,
              source: 'job_receive',
              parentLotId: originalLot._id,
              sourceJobId: job._id,
              processHistory: inheritedHistory,
              totalPcs: 0,
              remainingPcs: 0,
              totalMtrs: 0,
              remainingMtrs: 0,
              rate: trancheFinishedRate,
              warehouseId: originalLot.warehouseId || null,
              status: 'Available',
              companyId,
            },
          ],
          { session }
        );
      } else {
        finishedLot.processHistory = finishedLot.processHistory || [];
        finishedLot.processHistory.push(processHistoryEntry);
        // Blend the finished rate across tranches by value, not a flat overwrite.
        const existingValue = Number(finishedLot.rate || 0) * Number(finishedLot.totalMtrs || 0);
        const trancheValue = trancheFinishedRate * trancheQty;
        const newTotalMtrs = Number(finishedLot.totalMtrs || 0) + trancheQty;
        finishedLot.rate = newTotalMtrs > 0
          ? Number(((existingValue + trancheValue) / newTotalMtrs).toFixed(4))
          : trancheFinishedRate;
      }

      finishedLot.totalPcs = Number(finishedLot.totalPcs || 0) + tranchePcs;
      finishedLot.totalMtrs = Number(finishedLot.totalMtrs || 0) + trancheQty;
      await finishedLot.save({ session });

      await applyLotMovement({
        session,
        lot: finishedLot,
        companyId,
        deltaMts: trancheQty,
        deltaPcs: tranchePcs,
        type: 'RECEIVE',
        referenceId: job._id,
        idempotencyKey: `RECEIVE:${job._id}:${finishedLot._id}:${Date.now()}`,
        remarks: `Received from Job: ${job.jobCardNo}${isFinal ? '' : ' (partial)'}`,
      });

      job.finishedLotId = finishedLot._id;
      await job.save({ session });

      const accountingService = require('./accountingService');

      if (isFinal) {
        // WIP → Stock, valued off job.issueQty by design (see docblock) — must fire
        // exactly once per job, which "only on the final tranche" guarantees.
        await accountingService.onJobReceiveStockPost(
          job,
          { greyCostPerMtr, receivedQty: cumulativeReceivedQty },
          session
        );
        if (abnormalWastage > 0 && greyCostPerMtr > 0 && await accountingService.findJobIssuePosting(companyId, job._id, session)) {
          await accountingService.onAbnormalWastagePost(
            companyId,
            abnormalWastage,
            greyCostPerMtr,
            job._id,
            session
          );
        }
      }

      if (charges > 0 || gstAmount > 0) {
        await accountingService.onJobWorkChargesPost(
          {
            companyId,
            millId: job.workerId,
            charges,
            gstAmount,
            date: job.receiveDate || new Date(),
            _id: job._id,
            // JSM bill posting (Job Receive): round off and TDS on the bill's first line
            ...(receiveData.postBillFooter === true ? {
              roundOff: Number(receiveData.roundOff) || 0,
              tdsAmount: Number(receiveData.tdsAmount) || 0,
              tdsLedgerName: receiveData.tdsLedgerName || 'TDS ON JOBWORK',
              billNo: job.billGpNo || '',
            } : {}),
          },
          session
        );
      }

      try {
        const eventBus = require('../events/eventBus');
        eventBus.emitSafe('job.received', {
          companyId: String(companyId),
          jobId: job._id?.toString?.(),
          jobCardNo: job.jobCardNo,
          finishedLotId: finishedLot._id?.toString?.(),
          isFinal,
        });
      } catch {
        /* optional */
      }

      // Hybrid desktop: durable outbox for central sync (after commit, non-blocking)
      if (isHybridDesktop && options.enqueueOutbox !== false && !options.fromSync) {
        try {
          const crypto = require('crypto');
          const syncOutboxService = require('./syncOutboxService');
          const opId = operationId || crypto.randomUUID();
          // Use prefixed operationId to distinguish receive ops from issue ops on the same job
          const receiveOpId = opId.startsWith('RECV:') ? opId : `RECV:${opId}`;
          job.lastReceiveOperationId = receiveOpId;
          await job.save({ session });
          const payload = job.toObject ? job.toObject() : { ...job };
          await syncOutboxService.enqueue({
            operationId: receiveOpId,
            companyId,
            userId: receiveData.createdBy || options.userId || null,
            deviceId: options.deviceId || receiveData.deviceId || '',
            installationId: options.installationId || '',
            entityType: 'job_receive',
            entityId: job._id,
            operationType: 'create',
            payload: {
              ...payload,
              receivedQty: trancheQty,
              receivedPcs: tranchePcs,
              charges,
              gstAmount,
              isFinal,
              operationId: receiveOpId,
            },
            session,
          });
        } catch (outboxErr) {
          console.warn('Sync outbox enqueue after job receive:', outboxErr.message);
        }
      }

      return {
        job,
        newLot: finishedLot,
        wastage,
        abnormalWastage,
        finishedRate: trancheFinishedRate,
        isFinal,
        pendingQty: isFinal ? 0 : Number((Number(job.issueQty || 0) - cumulativeGrey).toFixed(4)),
      };
    });
  }

  async advanceStep(jobId, companyId, data = {}) {
    const job = await Job.findOne({ _id: jobId, companyId });
    if (!job) throw AppError.notFound('Job not found');
    if (!job.steps?.length) throw AppError.badRequest('Job has no process chain');

    const idx = job.currentStepIndex ?? 0;
    const step = job.steps[idx];
    if (!step) throw AppError.badRequest('Invalid step index');

    if (data.completeStep !== false) {
      step.receivedQty = data.receivedQty ?? step.receivedQty ?? job.issueQty;
      step.wastage = data.wastage ?? Math.max(0, (step.issueQty || job.issueQty) - step.receivedQty);
      step.charges = data.charges ?? step.charges ?? 0;
      step.status = data.requireQc ? 'QC-Pending' : 'Completed';
      step.completedAt = new Date();
    }

    if (step.status === 'Completed' && idx < job.steps.length - 1) {
      job.currentStepIndex = idx + 1;
      const next = job.steps[job.currentStepIndex];
      next.status = 'In-Process';
      next.startedAt = new Date();
      next.issueQty = step.receivedQty || job.issueQty;
      job.processType = next.processName;
      job.processId = next.processId || null;
      job.status = 'In-Process';
    } else if (step.status === 'QC-Pending') {
      job.status = 'In-Process';
    } else if (idx === job.steps.length - 1 && step.status === 'Completed') {
      job.status = 'In-Process';
    }

    await job.save();
    return job;
  }

  async performQc(jobId, companyId, { passed, notes = '' }) {
    const job = await Job.findOne({ _id: jobId, companyId });
    if (!job) throw AppError.notFound('Job not found');
    const idx = job.currentStepIndex ?? 0;
    const step = job.steps?.[idx];
    if (!step || step.status !== 'QC-Pending') {
      throw AppError.badRequest('No step pending QC');
    }

    step.qcPassed = passed !== false;
    step.qcNotes = notes;
    step.status = step.qcPassed ? 'QC-Pass' : 'QC-Pending';

    if (!step.qcPassed) {
      step.status = 'In-Process';
    } else if (idx < job.steps.length - 1) {
      job.currentStepIndex = idx + 1;
      const next = job.steps[job.currentStepIndex];
      next.status = 'In-Process';
      next.startedAt = new Date();
      next.issueQty = step.receivedQty || job.issueQty;
      job.processType = next.processName;
      job.processId = next.processId || null;
    }

    await job.save();
    return job;
  }

  async updateProcess(jobId, status, companyId) {
    const validStatuses = ['Issued', 'In-Process', 'Received', 'Partial', 'Cancelled'];
    if (!validStatuses.includes(status)) throw AppError.badRequest(`Invalid job status: ${status}`);

    if (status !== 'Cancelled') {
      return Job.findOneAndUpdate({ _id: jobId, companyId }, { status }, { new: true });
    }

    return withTransaction(async (session) => {
      const job = await Job.findOne({ _id: jobId, companyId }).session(session);
      if (!job) throw AppError.notFound('Job not found');
      if (job.status === 'Cancelled') {
        return job;
      }
      if (job.status === 'Received') {
        throw AppError.badRequest('Cannot cancel a received job. Reverse the receive first.');
      }

      // Issued / In-Process: restore lot qty taken at issue
      if (job.lotId && Number(job.issueQty || 0) > 0) {
        const lot = await loadLotForUpdate(session, job.lotId, companyId);
        const key = `ISSUE_CANCEL:${job._id}:${lot._id}`;
        const StockMovement = require('../models/StockMovement');
        const exists = await StockMovement.findOne({ companyId, idempotencyKey: key }).session(session);
        if (!exists) {
          // Temporarily reopen closed lots so restore can apply
          if (lot.status === 'Closed') lot.status = 'Available';
          await applyLotMovement({
            session,
            lot,
            companyId,
            deltaMts: job.issueQty || 0,
            deltaPcs: job.issuePcs || 0,
            type: 'ADJUSTMENT',
            referenceId: job._id,
            idempotencyKey: key,
            remarks: `Cancel Job Issue: ${job.jobCardNo}`,
          });
        }
      }

      // Reverse JobIssue accounting entry if present
      const AccountingEntry = require('../models/AccountingEntry');
      const originalEntry = await AccountingEntry.findOne({
        companyId,
        refType: 'JobIssue',
        refId: job._id,
        isReversed: { $ne: true },
      }).session(session);

      if (originalEntry) {
        const accountingService = require('./accountingService');
        const entryNo = await accountingService.generateEntryNo(companyId, 'JNL', session);
        const reversalLines = originalEntry.lines.map((line) => ({
          ledgerId: line.ledgerId,
          ledgerName: line.ledgerName,
          type: line.type === 'Dr' ? 'Cr' : 'Dr',
          amount: line.amount,
          narration: `Reversal: ${line.narration || ''}`,
        }));

        const reversalEntry = await AccountingEntry.create([{
          companyId,
          entryNo,
          entryDate: new Date(),
          voucherType: 'JobWorkAuto',
          refType: 'JobIssue',
          refId: job._id,
          lines: reversalLines,
          narration: `Reversal of Job Issue ${job.jobCardNo}`,
          isReversed: false,
        }], { session });

        await AccountingEntry.findByIdAndUpdate(
          originalEntry._id,
          { isReversed: true, reversalEntryId: reversalEntry[0]._id },
          { session }
        );
      }

      job.status = 'Cancelled';
      await job.save({ session });
      return job;
    });
  }

  async updateJobReceive(receiveData) {
    return withTransaction(async (session) => {
      const { jobId, companyId, billGpNo, receivedQty, receivedPcs, charges, gstAmount, receiveDate, isFinal, workerId, billType } = receiveData;
      const job = await Job.findOne({ _id: jobId, companyId }).session(session);
      if (!job) throw AppError.notFound('Job record not found');
      if (job.status !== 'Received' && job.status !== 'Partial') {
        throw AppError.badRequest('Only received or partial jobs can be updated. Current status: ' + job.status);
      }

      const newQty = Number(receivedQty != null ? receivedQty : job.receivedQty);
      // Grey returned (JSM balance basis); without it, grey = finish as before.
      const hasGrey = receiveData.receivedGreyQty != null && receiveData.receivedGreyQty !== '' && Number.isFinite(Number(receiveData.receivedGreyQty));
      const newGrey = hasGrey ? Math.max(0, Number(receiveData.receivedGreyQty)) : newQty;
      const hasGreyPcs = receiveData.receivedGreyPcs != null && receiveData.receivedGreyPcs !== '' && Number.isFinite(Number(receiveData.receivedGreyPcs));
      const newPcs = Number(receivedPcs != null ? receivedPcs : (job.receivedPcs || 0));
      const newCharges = charges != null ? Number(charges) : Number(job.processCharges || 0);
      const newGst = gstAmount != null ? Number(gstAmount) : Number(job.processGstAmount || 0);
      const newDate = receiveDate ? new Date(receiveDate) : (job.receiveDate || new Date());
      const oldQty = Number(job.receivedQty || 0);
      const oldPcs = Number(job.receivedPcs || 0);

      // Validate Bill/GP No uniqueness across different workers or receipts if changed
      if (billGpNo) {
        const cleanBill = String(billGpNo).trim();
        const incomingSerial = receiveData.serialNo ? String(receiveData.serialNo).trim() : (job.serialNo ? String(job.serialNo).trim() : null);
        const existingReceipt = await Job.findOne({
          billGpNo: cleanBill,
          companyId,
          _id: { $ne: job._id },
          status: { $in: ['Received', 'Partial'] },
        }).session(session);

        if (existingReceipt) {
          const existingSerial = existingReceipt.serialNo ? String(existingReceipt.serialNo).trim() : null;
          if (incomingSerial && existingSerial && incomingSerial !== existingSerial) {
            throw AppError.badRequest(`Duplicate Bill/GP No. "${cleanBill}" is already used in receipt #${existingSerial}. Duplicate save is not allowed.`);
          }
          if (String(existingReceipt.workerId) !== String(workerId || job.workerId)) {
            throw AppError.badRequest(`Bill/GP No. "${cleanBill}" is already used for a different Job Party.`);
          }
        }
      }

      // Check finished lot
      let finishedLot = null;
      if (job.finishedLotId) {
        finishedLot = await InventoryLot.findById(job.finishedLotId).session(session);
      }

      const qtyDelta = Number((newQty - oldQty).toFixed(4));
      const pcsDelta = newPcs - oldPcs;

      if (finishedLot && qtyDelta !== 0) {
        // If reducing quantity, ensure remainingMtrs doesn't go below 0
        if (Number(finishedLot.remainingMtrs) + qtyDelta < -0.0001) {
          throw AppError.badRequest(`Cannot reduce received quantity by ${-qtyDelta} Mts because ${Number(finishedLot.totalMtrs) - Number(finishedLot.remainingMtrs)} Mts have already been sold or used from this lot.`);
        }
        finishedLot.totalMtrs = Math.max(0, Number((Number(finishedLot.totalMtrs || 0) + qtyDelta).toFixed(4)));
        finishedLot.remainingMtrs = Math.max(0, Number((Number(finishedLot.remainingMtrs || 0) + qtyDelta).toFixed(4)));
        finishedLot.totalPcs = Math.max(0, Number((finishedLot.totalPcs || 0) + pcsDelta));
        finishedLot.remainingPcs = Math.max(0, Number((finishedLot.remainingPcs || 0) + pcsDelta));
        if (finishedLot.remainingMtrs > 0 && finishedLot.status === 'Closed') {
          finishedLot.status = 'Available';
        }
        await finishedLot.save({ session });
      }

      // Reverse previous accounting entries for this receive
      const AccountingEntry = require('../models/AccountingEntry');
      const journalEngineService = require('./journalEngineService');
      const entriesToReverse = await AccountingEntry.find({
        companyId,
        refId: job._id,
        $or: [
          { refType: 'JobReceive' },
          { refType: 'JobWorkCharges' },
          { refType: 'Journal' }
        ],
        isReversed: { $ne: true }
      }).session(session);

      for (const entry of entriesToReverse) {
        await journalEngineService.reverseJournal(companyId, entry._id, { session });
      }

      // Recompute wastage & final status
      const remainingGrey = Math.max(0, Number((Number(job.issueQty || 0) - newGrey).toFixed(4)));
      const isBalanceZero = remainingGrey <= 0.05;
      const finalFlag = isFinal === false ? false : (isFinal === true ? true : isBalanceZero);
      const tolerancePct = job.toleranceWastagePct ?? 3;
      let wastage = 0;
      let abnormalWastage = 0;
      if (finalFlag) {
        ({ wastage, abnormalWastage } = computeWastageSplit(job.issueQty, newGrey, tolerancePct));
      }

      // Update job record
      job.receivedQty = newQty;
      job.receivedPcs = newPcs;
      job.receivedGreyQty = newGrey;
      job.receivedGreyPcs = hasGreyPcs ? Math.max(0, Number(receiveData.receivedGreyPcs)) : newPcs;
      job.wastage = wastage;
      applyReceiptDetail(job, receiveData, { cumulative: false });
      job.processCharges = newCharges;
      job.processGstAmount = newGst;
      if (billGpNo != null) job.billGpNo = String(billGpNo).trim();
      applyReceiveTds(job, receiveData);
      if (receiveData.serialNo != null) job.serialNo = String(receiveData.serialNo).trim();
      if (workerId) job.workerId = workerId;
      if (billType) job.billType = billType;
      // Job / Mill Receipt bill posting (JSM): the bill's own round off and footer, as on a new receipt
      const billPosting = receiveData.postBillFooter === true;
      if (billPosting) {
        job.roundOff = Number((Number(receiveData.roundOff) || 0).toFixed(2));
        if (receiveData.billFooter && typeof receiveData.billFooter === 'object') job.billFooter = receiveData.billFooter;
      }
      job.receiveDate = newDate;
      job.status = finalFlag ? 'Received' : 'Partial';
      await job.save({ session });

      // Post new accounting entries
      const accountingService = require('./accountingService');
      const originalLot = await InventoryLot.findById(job.lotId).session(session);
      let greyCostPerMtr = Number(originalLot?.rate || 0) || 100;

      if (finalFlag) {
        await accountingService.onJobReceiveStockPost(
          job,
          { greyCostPerMtr, receivedQty: newQty },
          session
        );
        if (abnormalWastage > 0 && greyCostPerMtr > 0 && await accountingService.findJobIssuePosting(companyId, job._id, session)) {
          await accountingService.onAbnormalWastagePost(
            companyId,
            abnormalWastage,
            greyCostPerMtr,
            job._id,
            session
          );
        }
      }

      if (newCharges > 0 || newGst > 0) {
        await accountingService.onJobWorkChargesPost(
          {
            companyId,
            millId: job.workerId,
            charges: newCharges,
            gstAmount: newGst,
            date: job.receiveDate || new Date(),
            _id: job._id,
            ...(billPosting ? {
              roundOff: Number(receiveData.roundOff) || 0,
              tdsAmount: Number(receiveData.tdsAmount) || 0,
              tdsLedgerName: receiveData.tdsLedgerName || 'TDS ON JOBWORK',
              billNo: job.billGpNo || '',
            } : {}),
          },
          session
        );
      }

      try {
        const eventBus = require('../events/eventBus');
        eventBus.emitSafe('job.receive-updated', {
          companyId: String(companyId),
          jobId: job._id?.toString?.(),
          jobCardNo: job.jobCardNo,
        });
      } catch {
        /* optional */
      }

      return job;
    });
  }

  async reverseJobReceive(jobId, companyId) {
    return withTransaction(async (session) => {
      const job = await Job.findOne({ _id: jobId, companyId }).session(session);
      if (!job) throw AppError.notFound('Job not found');
      // Reversal undoes EVERYTHING received so far in one shot (all tranches at once),
      // not just the most recent one — there is no per-tranche undo.
      if (job.status !== 'Received' && job.status !== 'Partial') {
        throw AppError.badRequest('Only received (or partially received) jobs can be reversed. Current status: ' + job.status);
      }

      const AccountingEntry = require('../models/AccountingEntry');
      const journalEngineService = require('./journalEngineService');

      // Find and reverse the 3 accounting entries posted on receive
      // Look for entries with refType in ['JobReceive', 'JobWorkCharges'] or refType='Journal' and refId=jobId
      const entriesToReverse = await AccountingEntry.find({
        companyId,
        refId: job._id,
        $or: [
          { refType: 'JobReceive' },
          { refType: 'JobWorkCharges' },
          { refType: 'Journal' }
        ],
        isReversed: { $ne: true }
      }).session(session);

      for (const entry of entriesToReverse) {
        await journalEngineService.reverseJournal(companyId, entry._id, { session });
      }

      // Delete or mark finished lot as unused
      if (job.finishedLotId) {
        const finishedLot = await InventoryLot.findById(job.finishedLotId).session(session);
        if (finishedLot) {
          // Pre-existing bug fixed here: InventoryLot.status only allows
          // ['Available', 'Partially Used', 'Closed'] — 'Deleted' has never been a valid
          // value on this model, so this save always threw a validation error and
          // reverseJobReceive could never actually complete. 'Closed' is the closest
          // valid equivalent to "voided, no longer active stock."
          finishedLot.status = 'Closed';
          finishedLot.remainingMtrs = 0;
          finishedLot.remainingPcs = 0;
          await finishedLot.save({ session });
        }
      }

      // Restore original grey lot's remaining quantity to full
      if (job.lotId) {
        const originalLot = await InventoryLot.findById(job.lotId).session(session);
        if (originalLot) {
          originalLot.remainingMtrs = originalLot.totalMtrs;
          originalLot.remainingPcs = originalLot.totalPcs || 0;
          await originalLot.save({ session });
        }
      }

      // Update job status back to Issued — and, since receivedQty/receivedPcs now
      // ACCUMULATE across tranches (see receiveFromJob), reset every figure a receive
      // wrote so a fresh receive afterward starts from zero rather than adding onto
      // stale pre-reversal totals.
      job.status = 'Issued';
      job.receivedQty = 0;
      job.receivedPcs = 0;
      // Grey returned and the JSM receipt details go back to "not received" too.
      job.receivedGreyQty = null;
      job.receivedGreyPcs = null;
      job.receivedFinalQty = 0;
      job.receivedGreyKgs = 0;
      job.receivedKgs = 0;
      job.wastage = 0;
      job.processCharges = 0;
      job.processGstAmount = 0;
      job.billGpNo = '';
      job.finishedLotId = null;
      job.receiveReversedAt = new Date();
      // Store the first reversal entry ID for audit trail
      if (entriesToReverse.length > 0) {
        job.receiveReversalEntryId = entriesToReverse[0]._id;
      }
      await job.save({ session });

      try {
        const eventBus = require('../events/eventBus');
        eventBus.emitSafe('job.receive-reversed', {
          companyId: String(companyId),
          jobId: job._id?.toString?.(),
          jobCardNo: job.jobCardNo,
        });
      } catch {
        /* optional */
      }

      return job;
    });
  }

  async updateJobIssue(jobId, companyId, updateData = {}) {
    return withTransaction(async (session) => {
      const job = await Job.findOne({ _id: jobId, companyId }).session(session);
      if (!job) throw AppError.notFound('Job challan not found');

      const nextChallan = String(updateData.jobCardNo || updateData.challanNo || job.jobCardNo || '').trim();
      if (!nextChallan) throw AppError.badRequest('Challan number is required');

      if (nextChallan !== job.jobCardNo) {
        const dup = await Job.findOne({ jobCardNo: nextChallan, companyId, _id: { $ne: job._id } }).session(session);
        if (dup) {
          throw AppError.badRequest(`Challan number "${nextChallan}" is already occupied. Please use a different challan number.`);
        }
      }

      const oldQty = Number(job.issueQty) || 0;
      const oldPcs = Number(job.issuePcs) || 0;
      const newQty = updateData.issueQty != null ? Number(updateData.issueQty) || 0 : oldQty;
      const newPcs = updateData.issuePcs != null ? Number(updateData.issuePcs) || 0 : oldPcs;

      const oldLotId = String(job.lotId?._id || job.lotId || '');
      const newLotId = String(updateData.lotId || oldLotId);

      if (newLotId && oldLotId && newLotId !== oldLotId) {
        const oldLot = await loadLotForUpdate(session, oldLotId, companyId);
        await applyLotMovement({
          session,
          lot: oldLot,
          companyId,
          deltaMts: oldQty,
          deltaPcs: oldPcs,
          type: 'RECEIVE',
          referenceId: job._id,
          idempotencyKey: `ISSUE_EDIT_RET:${job._id}:${Date.now()}`,
          remarks: `Job Issue Edit Lot Return: ${nextChallan}`,
        });
        const newLot = await loadLotForUpdate(session, newLotId, companyId);
        await applyLotMovement({
          session,
          lot: newLot,
          companyId,
          deltaMts: -newQty,
          deltaPcs: -newPcs,
          type: 'ISSUE',
          referenceId: job._id,
          idempotencyKey: `ISSUE_EDIT_NEW:${job._id}:${Date.now()}`,
          remarks: `Job Issue Edit Lot Issue: ${nextChallan}`,
        });
        job.lotId = newLot._id;
      } else if (oldLotId && (newQty !== oldQty || newPcs !== oldPcs)) {
        const lot = await loadLotForUpdate(session, oldLotId, companyId);
        await applyLotMovement({
          session,
          lot,
          companyId,
          deltaMts: -(newQty - oldQty),
          deltaPcs: -(newPcs - oldPcs),
          type: newQty >= oldQty ? 'ISSUE' : 'RECEIVE',
          referenceId: job._id,
          idempotencyKey: `ISSUE_EDIT:${job._id}:${Date.now()}`,
          remarks: `Job Issue Edited: ${nextChallan}`,
        });
      }

      job.jobCardNo = nextChallan;
      job.challanNo = updateData.challanNo || nextChallan;
      if (updateData.issueDate || updateData.date) job.issueDate = new Date(updateData.issueDate || updateData.date);
      if (updateData.workerId !== undefined) job.workerId = updateData.workerId;
      if (updateData.processType !== undefined) job.processType = updateData.processType;
      if (updateData.finish !== undefined) job.finish = updateData.finish;
      job.issueQty = newQty;
      job.issuePcs = newPcs;
      if (updateData.weaver !== undefined) job.weaver = updateData.weaver;
      if (updateData.purchaseBillNo !== undefined) job.purchaseBillNo = updateData.purchaseBillNo;
      if (updateData.purchaseRate !== undefined) job.purchaseRate = Number(updateData.purchaseRate) || 0;
      const rate = updateData.jobRate ?? updateData.processCharges ?? updateData.chargesRate;
      if (rate !== undefined) {
        job.jobRate = Number(rate) || 0;
        job.processCharges = Number(rate) || 0;
        job.chargesRate = Number(rate) || 0;
      }
      if (updateData.transport !== undefined) job.transport = updateData.transport;
      if (updateData.lrNo !== undefined) job.lrNo = updateData.lrNo;
      if (updateData.issueCut !== undefined) job.issueCut = Number(updateData.issueCut) || 0;
      if (updateData.markaNo !== undefined) job.markaNo = updateData.markaNo;
      if (updateData.baleNo !== undefined) job.baleNo = updateData.baleNo;
      if (updateData.hsnCode !== undefined || updateData.hsnCd !== undefined) {
        job.hsnCode = updateData.hsnCode ?? updateData.hsnCd;
      }
      if (updateData.broker !== undefined) job.broker = updateData.broker;
      if (updateData.issueKgs !== undefined) job.issueKgs = Number(updateData.issueKgs) || 0;
      if (updateData.masterName !== undefined) job.masterName = updateData.masterName;
      if (updateData.remark !== undefined || updateData.remarks !== undefined) {
        job.remark = updateData.remark ?? updateData.remarks;
      }
      if (updateData.note !== undefined) job.note = updateData.note;
      if (updateData.gstType !== undefined) job.gstType = updateData.gstType;
      if (updateData.taxRate !== undefined) job.taxRate = Number(updateData.taxRate) || 0;
      if (updateData.reFinish !== undefined) job.reFinish = updateData.reFinish;

      await job.save({ session });
      return job;
    });
  }

  async getJobs(companyId, { status } = {}) {
    const query = { companyId };
    if (status) query.status = status;
    return Job.find(query)
      .populate({
        path: 'lotId',
        populate: {
          path: 'itemId',
          select: 'name'
        }
      })
      .populate('workerId', 'name gstin state')
      .populate('outputItemId', 'name category')
      .populate('finishedLotId', 'lotId remainingMtrs')
      .sort({ createdAt: -1 });
  }
}

module.exports = new JobService();
