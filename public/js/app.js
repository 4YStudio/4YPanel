import { createApp, watch, onMounted, ref, computed, markRaw } from '/js/vue.esm-browser.js';
import { store } from './store.js';
import { api } from './api.js';
import { toasts, removeToast, modalData, confirmModalAction, initModal, showToast } from './utils.js';

// 导入所有组件
import Login from './components/Login.js';
import Sidebar from './components/Sidebar.js?v=1.5.0';
import Dashboard from './components/Dashboard.js?v=2.4.7';
import ModsManager from './components/ModsManager.js';
import FileManager from './components/FileManager.js';
import PlayerManager from './components/PlayerManager.js';

import PluginManager from './components/PluginManager.js';
import ProgressModal from './components/ProgressModal.js';
import ServerPropertiesManager from './components/ServerPropertiesManager.js';
import Avatar from './components/Avatar.js';
import PanelSettings from './components/PanelSettings.js';
import PanelBackup from './components/PanelBackup.js';
import About from './components/About.js?v=1.5.0';
import JavaManager from './components/JavaManager.js';
import InstanceManager from './components/InstanceManager.js';
import CustomSelect from './components/CustomSelect.js';
import ScrollManager from './components/ScrollManager.js';
import ScrollDebugger from './components/ScrollDebugger.js';
import { createI18n, messages } from './i18n.js?v=2.4.2';
import { socket } from './socket.js';

const app = createApp({
    // 注册组件 (Vue 会自动处理 ProgressModal -> <progress-modal> 的映射)
    components: {
        Login,
        Sidebar,
        Dashboard,
        ModsManager,
        FileManager,
        PlayerManager,

        ProgressModal,
        ServerPropertiesManager,
        Avatar,
        PanelSettings,
        PanelBackup,
        About,
        JavaManager,
        InstanceManager,
        PluginManager,
        CustomSelect,
        ScrollManager,
        ScrollDebugger
    },
    setup() {
        const sidebarOpen = ref(false);

        const init = async () => {
            // Theme Init using localStorage
            const savedTheme = localStorage.getItem('theme') || 'dark';
            document.documentElement.setAttribute('data-bs-theme', savedTheme);

            // Language Init
            const savedLang = localStorage.getItem('lang') || 'zh';
            store.lang = savedLang;

            loadAppearanceImages();

            try {
                const appearanceRes = await api.get('/api/appearance/config');
                if (appearanceRes.data) {
                    applyAppearance(appearanceRes.data);
                }
            } catch (_) { }

            try {
                const { data } = await api.get('/api/auth/check');
                store.auth.initialized = !!data.initialized;
                store.auth.isSetup = !!data.has2FA;
                store.isSetup = !!data.isSetup;
                store.auth.loggedIn = !!data.authenticated;
                store.auth.username = data.username || '';
                store.auth.isSubAccount = !!data.isSubAccount;
                store.auth.permissions = data.permissions || [];
                if (!data.initialized) {
                    const qr = await api.get('/api/auth/qr');
                    store.auth.qrCode = qr.data.qr;
                    store.auth.secret = qr.data.secret;
                }

                if (store.auth.loggedIn) {
                    syncConfig();
                }
            } catch (e) { console.error(e); }
        };

        const syncConfig = async () => {
            try {
                const configRes = await api.get('/api/panel/config');
                if (configRes.data && configRes.data.consoleInfoPosition) {
                    store.consoleInfoPosition = configRes.data.consoleInfoPosition;
                }
                if (configRes.data && configRes.data.appearance) {
                    applyAppearance(configRes.data.appearance);
                }
            } catch (e) { console.error('Failed to sync config:', e); }
        };

        const loadPlugins = async () => {
            try {
                const [sidebarRes, componentsRes, dashboardCardsRes, translationsRes] = await Promise.all([
                    api.get('/api/plugins/sidebar-items'),
                    api.get('/api/plugins/components'),
                    api.get('/api/plugins/dashboard-cards'),
                    api.get('/api/plugins/translations')
                ]);

                if (translationsRes.data) {
                    // Merge plugin translations into global messages
                    for (const [lang, data] of Object.entries(translationsRes.data)) {
                        if (messages[lang]) {
                            if (!messages[lang].plugins) messages[lang].plugins = {};
                            Object.assign(messages[lang].plugins, data.plugins);
                        }
                    }
                }

                if (sidebarRes.data) {
                    store.pluginSidebarItems = sidebarRes.data;
                }

                if (dashboardCardsRes.data) {
                    store.dashboardCards = dashboardCardsRes.data;
                }

                if (componentsRes.data) {
                    for (const [compName, compInfo] of Object.entries(componentsRes.data)) {
                        try {
                            // Use a cache-busting timestamp for hot-reloading components
                            const module = await import(`/api/plugins/${compInfo.pluginId}/component/${compName}?t=${Date.now()}`);
                            if (module.default) {
                                // Store the actual component object in the store
                                // Use markRaw to avoid Vue performance warnings about reactive components
                                store.pluginComponents[compName] = markRaw(module.default);
                            }
                        } catch (e) {
                            console.error(`Failed to load plugin component ${compName}:`, e);
                        }
                    }
                }
            } catch (e) {
                console.error('Failed to load plugins:', e);
            }
        };

        window.loadPlugins = loadPlugins;

        const applyAppearance = (appearance) => {
            const root = document.documentElement;
            if (appearance.sidebarOpacity !== undefined) {
                root.style.setProperty('--app-sidebar-opacity', appearance.sidebarOpacity);
            }
            if (appearance.contentOpacity !== undefined) {
                root.style.setProperty('--app-content-opacity', appearance.contentOpacity);
            }
            if (appearance.cardOpacity !== undefined) {
                root.style.setProperty('--app-card-opacity', appearance.cardOpacity);
            }
            if (appearance.loginOpacity !== undefined) {
                root.style.setProperty('--app-login-opacity', appearance.loginOpacity);
            }
            if (appearance.instanceOpacity !== undefined) {
                root.style.setProperty('--app-instance-opacity', appearance.instanceOpacity);
            }
        };

        const loadAppearanceImages = async () => {
            try {
                const res = await api.get('/api/appearance/config');
                const cfg = res.data || {};
                if (cfg.hasLogo) {
                    store.customLogoUrl = '/api/appearance/logo?t=' + Date.now();
                    const favicon = document.querySelector("link[rel*='icon']") || document.createElement('link');
                    favicon.type = 'image/x-icon';
                    favicon.rel = 'icon';
                    favicon.href = store.customLogoUrl;
                    document.getElementsByTagName('head')[0].appendChild(favicon);
                }
                if (cfg.hasBackground) {
                    store.customBgUrl = '/api/appearance/background?t=' + Date.now();
                    document.documentElement.style.setProperty('--app-bg-image', `url(${store.customBgUrl})`);
                    document.body.classList.add('has-bg-image');
                } else {
                    store.customBgUrl = '';
                    document.documentElement.style.removeProperty('--app-bg-image');
                    document.body.classList.remove('has-bg-image');
                }
            } catch (_) { }
        };

        // 系统更新重启状态守护与轮询检测器
        let isSystemUpdateRestarting = false;
        let initialStartupTime = null;

        // 获取当前服务器启动时间基准
        api.get('/api/system/version').then(res => {
            if (res.data && res.data.startupTime) {
                initialStartupTime = res.data.startupTime;
            }
        }).catch(() => {});

        // 重启轮询检测器（双阶段保护：防止误判未退出的旧进程，精准检测新服务上线）
        let autoRefreshPoll = null;
        const startAutoRefreshPoll = () => {
            if (autoRefreshPoll) return; // already polling
            isSystemUpdateRestarting = true;
            store.task.visible = true;
            store.task.title = '系统更新';
            store.task.percent = 100;
            store.task.message = '更新完成，等待面板重启...';
            store.task.subMessage = '';
            store.task.speed = 0;
            store.task.canCancel = false;
            store.task.onCancel = null;

            const pollStartTime = Date.now();
            autoRefreshPoll = setInterval(async () => {
                // 后端延时 2 秒发送信号退出进程，前 3 秒直接等待，防止探测到尚未退出的旧服务
                if (Date.now() - pollStartTime < 3000) return;

                try {
                    const resp = await fetch('/api/system/version?t=' + Date.now(), { cache: 'no-store' });
                    if (resp.ok) {
                        const data = await resp.json();
                        // 探测到新服务启动（启动时间变化，或等待超 5 秒且接口响应正常）
                        if (!initialStartupTime || data.startupTime !== initialStartupTime || (Date.now() - pollStartTime > 5000)) {
                            clearInterval(autoRefreshPoll);
                            autoRefreshPoll = null;
                            store.task.message = '重启成功，正在载入新版本...';
                            setTimeout(() => {
                                location.reload();
                            }, 1000);
                        }
                    }
                } catch (e) {
                    /* 探测失败表示旧服务正在退出或新服务尚未监听，属正常现象，继续轮询 */
                }
            }, 1500);
        };

        // 同步后台系统更新状态（用于页面初次加载、刷新恢复以及 Socket 断线重连后恢复）
        const syncUpdateStatus = async () => {
            if (!store.auth.loggedIn) return;
            try {
                const res = await api.get('/api/system/update/status');
                const data = res.data;
                if (data && (data.isUpdating || data.step === 'restarting')) {
                    store.task.visible = true;
                    store.task.title = '系统更新';
                    store.task.message = data.message || (data.step === 'restarting' ? '更新完成，等待面板重启...' : '正在更新系统...');
                    store.task.fileName = data.fileName || '';
                    store.task.percent = data.progress || 0;
                    store.task.subMessage = (data.progress || 0) + '%';
                    store.task.speed = data.speed || 0;
                    store.task.processedSize = data.processedSize || 0;
                    store.task.totalSize = data.totalSize || 0;

                    if (data.step === 'downloading') {
                        store.task.canCancel = true;
                        store.task.onCancel = async () => {
                            try {
                                store.task.message = '正在取消...';
                                await api.post('/api/system/update/cancel');
                            } catch (e) {
                                console.error('Cancel failed', e);
                            }
                        };
                    } else {
                        store.task.canCancel = false;
                        store.task.onCancel = null;
                    }

                    if (data.step === 'restarting') {
                        startAutoRefreshPoll();
                    }
                }
            } catch (e) { }
        };

        socket.on('update_status', (data) => {
            store.task.visible = true;
            store.task.title = '系统更新';
            store.task.message = data.message;
            store.task.fileName = data.fileName !== undefined ? data.fileName : (data.step === 'downloading' ? store.task.fileName : '');
            if (data.step === 'error' || data.step === 'cancelled') {
                if (data.step === 'error') {
                    showToast(data.message, 'danger');
                } else {
                    showToast('更新已取消', 'info');
                }
                store.task.fileName = '';
                store.task.canCancel = false;
                store.task.onCancel = null;
                isSystemUpdateRestarting = false;
                setTimeout(() => {
                    store.task.visible = false;
                }, 3000);
            }
            if (data.step === 'downloading') {
                store.task.canCancel = true;
                store.task.onCancel = async () => {
                    try {
                        store.task.message = '正在取消...';
                        await api.post('/api/system/update/cancel');
                    } catch (e) {
                        console.error('Cancel failed', e);
                    }
                };
            }
            if (data.step === 'applying') {
                store.task.canCancel = false;
                store.task.onCancel = null;
            }
            if (data.step === 'restarting') {
                store.task.fileName = '';
                store.task.canCancel = false;
                store.task.onCancel = null;
                startAutoRefreshPoll();
            }
        });
        socket.on('update_progress', (data) => {
            store.task.percent = data.progress;
            store.task.subMessage = data.progress + '%';
            store.task.speed = data.speed || 0;
            store.task.processedSize = data.processedSize || 0;
            store.task.totalSize = data.totalSize || 0;
            if (data.fileName) {
                store.task.fileName = data.fileName;
            }
        });

        // 只有在明确进入了重启阶段，Socket 断开才触发重启轮询
        // 严禁在下载中或应用阶段因为网络抖动/断线重连而误触发重启轮询与页面刷新
        socket.on('disconnect', () => {
            if (isSystemUpdateRestarting) {
                startAutoRefreshPoll();
            }
        });

        const postLogin = () => {
            syncConfig();
            loadAppearanceImages();
            syncUpdateStatus();
            api.get('/api/server/status').then(res => {
                store.isRunning = res.data.running;
                store.serverStatus = res.data.status || (res.data.running ? 'running' : 'stopped');
                if (Array.isArray(res.data.onlinePlayers)) {
                    store.onlinePlayers = res.data.onlinePlayers;
                }
            });

            // Load plugins
            loadPlugins();

            // Socket 监听
            socket.emit('req_history');
            socket.emit('req_players');
            socket.on('console_history', history => {
                if (!store.currentInstanceId) store.logs = history;
            });
            socket.on('console', l => {
                if (!store.currentInstanceId) {
                    store.logs.push(l);
                    if (store.logs.length > 1000) store.logs.shift();
                }
            });
            socket.on('status', s => {
                if (typeof s === 'boolean') {
                    store.isRunning = s;
                    store.serverStatus = s ? 'running' : 'stopped';
                } else if (typeof s === 'object' && s !== null) {
                    store.isRunning = (s.isRunning !== undefined) ? s.isRunning : (s.status === 'running' || s.status === 'starting');
                    store.serverStatus = s.status || (store.isRunning ? 'running' : 'stopped');
                    if (Array.isArray(s.onlinePlayerList)) {
                        store.onlinePlayers = s.onlinePlayerList;
                    }
                    if (s.onlinePlayers !== undefined) {
                        store.stats.mc.online = s.onlinePlayers;
                    }
                }
            });
            socket.on('players_update', p => store.onlinePlayers = p);
            socket.on('system_stats', d => {
                // Partial update to preserve mc stats and instance-specific settings if missing in update
                if (d.mc) {
                    Object.assign(store.stats, d);
                    // 同步在线玩家列表
                    if (Array.isArray(d.mc.onlinePlayerList) && (!store.currentInstanceId || store.currentInstanceId === d.activeInstanceId)) {
                        store.onlinePlayers = d.mc.onlinePlayerList;
                    }
                } else {
                    // Preserve existing mc stats if backend didn't send them
                    const oldMc = store.stats.mc;
                    Object.assign(store.stats, d);
                    store.stats.mc = oldMc;
                }
                if (d.status !== undefined) store.serverStatus = d.status;
                else if (d.isRunning !== undefined) store.serverStatus = d.isRunning ? 'running' : 'stopped';
                if (d.hasBackupMod !== undefined) { store.hasBackupMod = d.hasBackupMod; store.stats.hasBackupMod = d.hasBackupMod; }
                if (d.hasEasyAuth !== undefined) { store.hasEasyAuth = d.hasEasyAuth; store.stats.hasEasyAuth = d.hasEasyAuth; }
                if (d.hasVoicechat !== undefined) { store.hasVoicechat = d.hasVoicechat; store.stats.hasVoicechat = d.hasVoicechat; }
                if (d.isSetup !== undefined && !store.isInstallingCore) {
                    const isTargetInst = !d.activeInstanceId || !store.currentInstanceId || d.activeInstanceId === store.currentInstanceId;
                    if (isTargetInst) {
                        if (!store.isSetup || d.isSetup) {
                            store.isSetup = d.isSetup;
                        }
                    }
                }
            });

            // 回档进度监听
            socket.on('restore_progress', (data) => {
                store.task.visible = true;
                store.task.title = '系统回档中';
                store.task.percent = data.percent;
                store.task.message = data.message;
                store.task.subMessage = data.percent + '%';
            });

            const handleRestoreProgress = (data) => {
                store.task.visible = true;
                store.task.title = '系统回档中';
                store.task.percent = data.percent;
                store.task.message = data.message;
                store.task.subMessage = data.percent + '%';
            };
            const handleRestoreCompleted = () => {
                store.task.percent = 100;
                store.task.message = '回档成功！';
                setTimeout(() => {
                    store.task.visible = false;
                    showToast('回档流程结束');
                }, 1000);
            };
            const handleRestoreError = (msg) => {
                store.task.visible = false;
                showToast('回档出错: ' + msg, 'danger');
            };

            socket.on('restore_completed', handleRestoreCompleted);
            socket.on('restore_error', handleRestoreError);

            // Instance-specific Socket Switching
            watch(() => store.currentInstanceId, (newId, oldId) => {
                if (oldId) {
                    socket.off(`console_history:${oldId}`);
                    socket.off(`console:${oldId}`);
                    socket.off(`status:${oldId}`);
                    socket.off(`players_update:${oldId}`);
                    socket.off(`restore_progress:${oldId}`);
                    socket.off(`restore_completed:${oldId}`);
                    socket.off(`restore_error:${oldId}`);
                }
                if (newId) {
                    const active = store.instanceList.find(i => i.id === newId);
                    if (active) {
                        store.isRunning = active.isRunning;
                        if (active.status) store.serverStatus = active.status;
                    }
                    store.logs = [];
                    socket.on(`console_history:${newId}`, history => {
                        store.logs = history;
                    });
                    socket.emit('req_history', newId);
                    socket.on(`console:${newId}`, l => {
                        store.logs.push(l);
                        if (store.logs.length > 1000) store.logs.shift();
                    });
                    socket.on(`status:${newId}`, s => {
                        store.isRunning = s.isRunning;
                        store.serverStatus = s.status || (s.isRunning ? 'running' : 'stopped');
                        store.hasBackupMod = s.hasBackupMod;
                        store.hasEasyAuth = s.hasEasyAuth;
                        store.hasVoicechat = s.hasVoicechat;
                        store.stats.hasBackupMod = s.hasBackupMod;
                        store.stats.hasEasyAuth = s.hasEasyAuth;
                        store.stats.hasVoicechat = s.hasVoicechat;
                        store.stats.mc.port = s.port;
                        store.stats.mc.maxPlayers = s.maxPlayers;
                        store.stats.mc.motd = s.motd;
                        if (s.onlinePlayers !== undefined) store.stats.mc.online = s.onlinePlayers;
                        if (Array.isArray(s.onlinePlayerList)) store.onlinePlayers = s.onlinePlayerList;
                        store.stats.version = s.version;
                        store.stats.loaderType = s.loaderType || 'fabric';
                        store.stats.backupStrategy = s.backupStrategy;
                        store.stats.autoBackupEnabled = s.autoBackupEnabled;
                        store.stats.autoBackupMode = s.autoBackupMode;
                        store.stats.autoBackupInterval = s.autoBackupInterval;
                        store.stats.autoBackupIntervalHours = s.autoBackupIntervalHours;
                        store.stats.autoBackupIntervalMinutes = s.autoBackupIntervalMinutes;
                        store.stats.autoBackupScheduleTime = s.autoBackupScheduleTime;
                        store.stats.autoBackupScheduleDays = s.autoBackupScheduleDays;
                        store.stats.autoBackupOnlyIfPlayersOnline = s.autoBackupOnlyIfPlayersOnline;
                        store.stats.maxBackupCount = s.maxBackupCount;
                        if (s.isSetup !== undefined && !store.isInstallingCore) {
                            if (!store.isSetup || s.isSetup) {
                                store.isSetup = s.isSetup;
                            }
                        }
                    });
                    socket.on(`players_update:${newId}`, p => store.onlinePlayers = p);
                    socket.emit('req_players', newId);
                    // 主动拉取一次实例在线状态与玩家
                    api.get('/api/server/status', { params: { instanceId: newId } }).then(res => {
                        if (res.data && Array.isArray(res.data.onlinePlayers)) {
                            store.onlinePlayers = res.data.onlinePlayers;
                        }
                    }).catch(() => {});
                    socket.on(`restore_progress:${newId}`, handleRestoreProgress);
                    socket.on(`restore_completed:${newId}`, handleRestoreCompleted);
                    socket.on(`restore_error:${newId}`, handleRestoreError);
                }
            });

            socket.on('connect', () => {
                if (store.currentInstanceId) {
                    socket.emit('req_history', store.currentInstanceId);
                    socket.emit('req_players', store.currentInstanceId);
                } else {
                    socket.emit('req_history');
                    socket.emit('req_players');
                }
                syncUpdateStatus();
            });

            // Initial fetch
            api.get('/api/instances/list').then(res => {
                store.instanceList = res.data.instances || res.data;
                if (!store.currentInstanceId && res.data.activeInstanceId) {
                    store.currentInstanceId = res.data.activeInstanceId;
                }
                if (store.currentInstanceId) {
                    const active = store.instanceList.find(i => i.id === store.currentInstanceId);
                    if (active) {
                        store.isRunning = active.isRunning;
                        if (active.status) store.serverStatus = active.status;
                        if (active.isSetup !== undefined && !store.isInstallingCore) {
                            if (!store.isSetup || active.isSetup) {
                                store.isSetup = active.isSetup;
                            }
                        }
                    }
                }
            });
            socket.on('instances_update', list => {
                store.instanceList = list;
                if (store.currentInstanceId) {
                    const active = list.find(i => i.id === store.currentInstanceId);
                    if (active) {
                        store.isRunning = active.isRunning;
                        if (active.status) store.serverStatus = active.status;
                        if (active.isSetup !== undefined && !store.isInstallingCore) {
                            if (!store.isSetup || active.isSetup) {
                                store.isSetup = active.isSetup;
                            }
                        }
                    }
                }
            });
        };

        watch(() => store.auth.loggedIn, (val) => {
            if (val) postLogin();
        });

        watch(() => store.view, (newView, oldView) => {
            if (newView !== oldView && oldView) {
                store.prevView = oldView;
            }

            if (store.auth.loggedIn && store.auth.isSubAccount) {
                const VIEW_PERMISSIONS = {
                    'properties': 'instance.properties',
                    'mods': 'instance.mods',
                    'files': 'instance.files',
                    'players': 'instance.players',
                    'panel-settings': 'panel.settings'
                };
                let requiredPerm = VIEW_PERMISSIONS[newView];

                const isPlugin = store.pluginSidebarItems.find(item => item.view === newView);
                if (isPlugin) {
                    if (isPlugin.id.includes('backup')) requiredPerm = 'instance.backups';
                    else if (isPlugin.id.includes('modrinth')) requiredPerm = 'instance.mods';
                    else requiredPerm = 'panel.plugins';
                }

                if (requiredPerm && !(store.auth.permissions || []).includes(requiredPerm)) {
                    store.view = 'dashboard';
                }
            }
        });

        onMounted(() => {
            init();
            initModal(); // 初始化 Bootstrap Modal
            if (store.auth.loggedIn) postLogin();
        });

        const currentPluginItem = computed(() => {
            return store.pluginSidebarItems.find(item => item.view === store.view);
        });

        const isGlobalPluginView = computed(() => {
            const item = currentPluginItem.value;
            if (item) {
                if (item.location === 'global') return true;
                if (item.location === 'both') {
                    return !store.currentInstanceId || store.prevView === 'instance-manager';
                }
                return false;
            }
            return store.view === 'frp-manager';
        });

        const isInstancePluginView = computed(() => {
            const item = currentPluginItem.value;
            if (!item) return false;
            return !isGlobalPluginView.value;
        });

        const isPluginView = computed(() => {
            return isGlobalPluginView.value || isInstancePluginView.value;
        });

        let lastPluginComponent = null;
        const pluginViewComponent = computed(() => {
            const item = currentPluginItem.value;
            if (item) {
                const comp = store.pluginComponents[item.view] || item.view;
                lastPluginComponent = comp;
                return comp;
            }
            if (store.view === 'frp-manager') {
                return store.pluginComponents['frp-manager'] || 'frp-manager';
            }
            return lastPluginComponent || 'div';
        });

        return {
            store,
            toasts,
            removeToast,
            modalData,
            confirmModalAction,
            sidebarOpen,
            isPluginView,
            isGlobalPluginView,
            isInstancePluginView,
            pluginViewComponent
        };
    }
});

app.component('CustomSelect', CustomSelect);
app.component('Avatar', Avatar);
app.component('avatar', Avatar);

app.config.globalProperties.$t = createI18n(store);
app.mount('#app');