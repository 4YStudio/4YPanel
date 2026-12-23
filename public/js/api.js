import { store } from './store.js';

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

export const api = {
    get: (url, config = {}) => axios.get(url, config),
    post: (url, data, config = {}) => axios.post(url, data, config),
    delete: (url, config = {}) => axios.delete(url, config),
    put: (url, data, config = {}) => axios.put(url, data, config)
};