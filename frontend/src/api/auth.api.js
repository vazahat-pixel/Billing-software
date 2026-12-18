import { get, post, put, del, unwrap } from './http';
import { getDeviceIdentity } from '../utils/deviceIdentity';

export const authApi = {
  // Licence binding needs the machine identity at login; resolving it must
  // never block the attempt, so a failure just sends the credentials alone.
  login: async (payload) => {
    let identity = {};
    try {
      identity = await getDeviceIdentity();
    } catch {
      /* backend treats a missing deviceId as unbound */
    }
    return unwrap(post('/auth/login', { ...payload, ...identity }));
  },
  register: (payload) => unwrap(post('/auth/register', payload)),
  sendRegistrationOtp: (payload) => unwrap(post('/auth/send-registration-otp', payload)),
  verifyRegistrationOtp: (payload) => unwrap(post('/auth/verify-registration-otp', payload)),
  // /auth/me returns { user }, not the usual { data } envelope. unwrap()
  // therefore hands back the wrapper; callers need the inner profile.
  me: async () => {
    const body = await unwrap(get('/auth/me', undefined, { skipAuthRedirect: true, forceNetwork: true, silent: true }));
    if (body && typeof body === 'object' && body.user && typeof body.user === 'object') {
      return body.user;
    }
    return body;
  },
  changePassword: (payload) => unwrap(post('/auth/change-password', payload)),
  forgotPassword: (payload) => unwrap(post('/auth/forgot-password', payload)),
  resetPassword: (payload) => unwrap(post('/auth/reset-password', payload)),
  listCompanies: () => unwrap(get('/auth/companies')),
  createCompany: (payload) => unwrap(post('/auth/companies', payload)),
  switchCompany: (companyId) => unwrap(post('/auth/switch-company', { companyId })),
  updateCompany: (payload, companyId) => companyId ? unwrap(put(`/auth/companies/${companyId}`, payload)) : unwrap(put('/auth/company', payload)),
  deleteCompany: (companyId) => unwrap(del(`/auth/companies/${companyId}`)),
};

export default authApi;
