import { store } from './store.js';
import { showToast } from './utils.js';

// Add instanceId to all requests if set
axios.interceptors.request.use(config => {
    if (store.currentInstanceId) {
        const hasExplicitInstance = (value) =>
            value && value.instanceId !== undefined && value.instanceId !== null && value.instanceId !== '';
        if (config.method === 'get' || config.method === 'delete') {
            if (!config.params || config.params.instanceId === undefined || config.params.instanceId === null) {
                config.params = { ...config.params, instanceId: store.currentInstanceId };
            }
        } else {
            if (config.data instanceof FormData) {
                if (!config.data.has('instanceId')) config.data.append('instanceId', store.currentInstanceId);
            } else if (config.data && typeof config.data === 'object') {
                if (!hasExplicitInstance(config.data)) {
                    config.data = { ...config.data, instanceId: store.currentInstanceId };
                }
            } else {
                if (!config.params || config.params.instanceId === undefined || config.params.instanceId === null) {
                    config.params = { ...config.params, instanceId: store.currentInstanceId };
                }
            }
        }
    }
    return config;
});


// 会话在面板重启或过期后失效时，后端会在上传等请求上返回 401；
// 统一回到登录页，避免停留在陈旧界面继续操作导致 401 被代理转成 502。
let authExpiredNotifying = false;
axios.interceptors.response.use(
    response => response,
    error => {
        const status = error?.response?.status;
        const url = error?.config?.url || '';
        const isAuthEndpoint = /^\/api\/auth(\/|$)/.test(url);
        if (status === 401 && store.auth.loggedIn && !isAuthEndpoint && !authExpiredNotifying) {
            authExpiredNotifying = true;
            store.auth.loggedIn = false;
            store.auth.isSubAccount = false;
            store.auth.username = '';
            store.auth.permissions = [];
            showToast('common.session_expired', 'warning');
            setTimeout(() => { authExpiredNotifying = false; }, 1500);
        }
        return Promise.reject(error);
    }
);

export const api = {
    get: (url, config = {}) => axios.get(url, config),
    post: (url, data, config = {}) => axios.post(url, data, config),
    delete: (url, config = {}) => axios.delete(url, config),
    put: (url, data, config = {}) => axios.put(url, data, config)
};