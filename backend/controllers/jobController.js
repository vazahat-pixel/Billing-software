const jobService = require('../services/jobService');
const Job = require('../models/Job');
const { isOfflineSync, renumberIfTaken } = require('../utils/offlineRenumber');

exports.issueToJob = async (req, res) => {
  try {
    req.body.companyId = req.companyId;
    if (isOfflineSync(req)) {
      // The service numbers by jobCardNo || challanNo; check the same value.
      if (!req.body.jobCardNo && req.body.challanNo) req.body.jobCardNo = req.body.challanNo;
      await renumberIfTaken(req, res, { Model: Job, field: 'jobCardNo', alsoCheck: ['challanNo'], clear: ['challanNo'] });
    }
    const job = await jobService.issueToJob(req.body);
    res.status(201).json({ success: true, data: job });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.receiveFromJob = async (req, res) => {
  try {
    req.body.companyId = req.companyId;
    const result = await jobService.receiveFromJob(req.body);
    res.status(201).json({ success: true, data: result });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.updateJobIssue = async (req, res) => {
  try {
    const job = await jobService.updateJobIssue(req.params.id, req.companyId, req.body);
    res.status(200).json({ success: true, data: job });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.updateJobReceive = async (req, res) => {
  try {
    req.body.companyId = req.companyId;
    if (req.params.id) req.body.jobId = req.params.id;
    const result = await jobService.updateJobReceive(req.body);
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.updateProcess = async (req, res) => {
  try {
    const { jobId, status } = req.body;
    const companyId = req.companyId || req.body.companyId;
    const job = await jobService.updateProcess(jobId, status, companyId);
    res.status(200).json({ success: true, data: job });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.reverseJobReceive = async (req, res) => {
  try {
    const { jobId } = req.body;
    const companyId = req.companyId || req.body.companyId;
    if (!jobId) {
      return res.status(400).json({ success: false, message: 'jobId is required' });
    }
    const job = await jobService.reverseJobReceive(jobId, companyId);
    res.status(200).json({ success: true, data: job });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getJobs = async (req, res) => {
  try {
    const companyId = req.companyId || req.query.companyId;
    const jobs = await jobService.getJobs(companyId);
    res.status(200).json({ success: true, data: jobs });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
