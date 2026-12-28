import { ref, reactive, computed, onMounted, onUnmounted, watch, nextTick, getCurrentInstance } from '/js/vue.esm-browser.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { showToast, openModal, waitForPanel, uploadFileWithChunk, isLargeFile } from '../utils.js';

export default {
    template: `
    <div class="ps-root">
        <!-- 顶部标题栏 -->
        <div class="ps-header">
            <div class="ps-header-left">
                <button type="button" class="btn-back ps-back" @click="store.view = store.prevView || 'instance-manager'" :title="$t('common.back')">
                    <i class="fa-solid fa-chevron-left"></i>
                </button>
                <div class="ps-header-title">
                    <h3><i class="fa-solid fa-sliders"></i><span>{{ $t('panel_settings.title') }}</span></h3>
                </div>
            </div>
            <div class="ps-header-actions">
                <button v-if="showHeaderSave" type="button" class="btn btn-primary ps-save-btn" @click="saveConfig" :disabled="saving">
                    <span v-if="saving" class="spinner-border spinner-border-sm"></span>
                    <i v-else class="fa-solid fa-floppy-disk"></i>
                    <span>{{ saving ? $t('common.loading') : $t('common.save') }}</span>
                </button>
            </div>
        </div>

        <!-- 加载状态 -->
        <div v-if="loading" class="ps-loading">
            <div class="spinner-border text-primary" role="status"></div>
            <p class="mb-0">{{ $t('common.loading') }}</p>
        </div>

        <!-- 主体布局 -->
        <div v-else class="ps-layout">
            <!-- 侧边导航 -->
            <aside class="ps-sidebar">
                <div class="ps-sidebar-title">{{ $t('panel_settings.ps_nav') }}</div>
                <nav class="ps-nav">
                    <button v-for="tab in settingsTabs" :key="tab.id" type="button" class="ps-nav-item"
                        :class="{ active: activeSettingsTab === tab.id }"
                        @click="switchSettingsTab(tab.id)">
                        <span class="ps-nav-icon"><i class="fa-solid" :class="tab.icon"></i></span>
                        <span class="ps-nav-label">{{ tab.label }}</span>
                        <span v-if="tab.id === 'subaccounts' && users.length" class="ps-nav-count">{{ users.length }}</span>
                    </button>
                </nav>
            </aside>

            <!-- 内容区 -->
            <section class="ps-content custom-scrollbar" ref="contentRef">
                <div class="ps-content-inner">

                    <!-- 1. 基础设置 -->
                    <div v-show="activeSettingsTab === 'basic'" class="ps-panel">
                        <div class="ps-panel-head">
                            <span class="ps-panel-icon tone-blue"><i class="fa-solid fa-sliders"></i></span>
                            <div class="ps-panel-head-text">
                                <h4>{{ $t('panel_settings.basic') }}</h4>
                                <p>{{ $t('panel_settings.ps_basic_desc') }}</p>
                            </div>
                        </div>

                        <div class="ps-card">
                            <div class="ps-card-head">
                                <h6 class="ps-card-title"><i class="fa-solid fa-network-wired"></i>{{ $t('panel_settings.ps_network_title') }}</h6>
                                <p class="ps-card-desc">{{ $t('panel_settings.ps_network_desc') }}</p>
                            </div>
                            <div class="ps-card-body">
                                <div class="ps-grid">
                                    <div class="ps-field">
                                        <label class="ps-label">{{ $t('panel_settings.host') }}</label>
                                        <div class="input-group">
                                            <span class="input-group-text ps-addon"><i class="fa-solid fa-server"></i></span>
                                            <input type="text" class="form-control" v-model="config.host" placeholder="0.0.0.0">
                                        </div>
                                        <div class="ps-presets">
                                            <button type="button" class="ps-chip-btn" :class="{ active: config.host === '0.0.0.0' }" @click="config.host = '0.0.0.0'">{{ $t('panel_settings.host_all') }}</button>
                                            <button type="button" class="ps-chip-btn" :class="{ active: config.host === '127.0.0.1' }" @click="config.host = '127.0.0.1'">{{ $t('panel_settings.host_local') }}</button>
                                        </div>
                                        <p class="ps-hint">{{ $t('panel_settings.host_desc') }}</p>
                                    </div>
                                    <div class="ps-field">
                                        <label class="ps-label">{{ $t('panel_settings.port') }}</label>
                                        <div class="input-group">
                                            <span class="input-group-text ps-addon"><i class="fa-solid fa-plug"></i></span>
                                            <input type="number" class="form-control" v-model.number="config.port" min="1024" max="65535">
                                        </div>
                                        <p class="ps-hint">{{ $t('panel_settings.port_desc') }}</p>
                                    </div>
                                    <div v-if="lanIps && lanIps.length" class="ps-lan">
                                        <span class="ps-lan-label"><i class="fa-solid fa-circle-info"></i>{{ $t('panel_settings.lan_addresses') }}</span>
                                        <span v-for="ip in lanIps" :key="ip" class="ps-lan-chip">http://{{ ip }}:{{ config.port }}</span>
                                    </div>
                                    <div class="ps-field">
                                        <label class="ps-label">{{ $t('panel_settings.console_info_position') }}</label>
                                        <CustomSelect v-model="config.consoleInfoPosition" :options="[{value: 'top', label: $t('panel_settings.pos_top')}, {value: 'sidebar', label: $t('panel_settings.pos_sidebar')}]" />
                                        <p class="ps-hint">{{ $t('panel_settings.ps_console_pos_hint') }}</p>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div class="ps-card">
                            <div class="ps-card-head">
                                <h6 class="ps-card-title"><i class="fa-solid fa-language"></i>{{ $t('panel_settings.ps_ui_title') }}</h6>
                                <p class="ps-card-desc">{{ $t('panel_settings.ps_ui_desc') }}</p>
                            </div>
                            <div class="ps-card-body">
                                <div class="ps-grid">
                                    <div class="ps-field">
                                        <label class="ps-label">{{ $t('panel_settings.default_lang') }}</label>
                                        <CustomSelect v-model="config.defaultLang" :options="[{value: 'zh', label: '中文'}, {value: 'en', label: 'English'}]" />
                                    </div>
                                    <div class="ps-field">
                                        <label class="ps-label">{{ $t('panel_settings.theme') }}</label>
                                        <CustomSelect v-model="config.theme" :options="[{value: 'light', label: $t('panel_settings.theme_light')}, {value: 'dark', label: $t('panel_settings.theme_dark')}, {value: 'auto', label: $t('panel_settings.theme_auto')}]" />
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div class="ps-card">
                            <div class="ps-card-head">
                                <h6 class="ps-card-title"><i class="fa-brands fa-github"></i>{{ $t('panel_settings.ps_github_title') }}</h6>
                                <p class="ps-card-desc">{{ $t('panel_settings.github_proxy_desc') }}</p>
                            </div>
                            <div class="ps-card-body">
                                <div class="ps-field">
                                    <label class="ps-label">{{ $t('panel_settings.github_proxy') }}</label>
                                    <div class="input-group">
                                        <span class="input-group-text ps-addon"><i class="fa-solid fa-bolt-lightning text-warning"></i></span>
                                        <input type="text" class="form-control" v-model="config.githubProxy" placeholder="https://...">
                                    </div>
                                    <div class="ps-presets">
                                        <button v-for="p in githubProxyPresets" :key="p.url" type="button" class="ps-chip-btn ps-proxy-chip"
                                            :class="{ active: config.githubProxy === p.url }"
                                            @click="config.githubProxy = p.url">
                                            <span>{{ p.label }}</span>
                                            <span v-if="p.tag" class="ps-chip-tag">{{ p.tag }}</span>
                                        </button>
                                    </div>
                                    <p class="ps-hint">{{ $t('panel_settings.ps_github_hint') }}</p>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- 2. 安全设置 -->
                    <div v-show="activeSettingsTab === 'security'" class="ps-panel">
                        <div class="ps-panel-head">
                            <span class="ps-panel-icon tone-red"><i class="fa-solid fa-shield-halved"></i></span>
                            <div class="ps-panel-head-text">
                                <h4>{{ $t('panel_settings.security') }}</h4>
                                <p>{{ $t('panel_settings.ps_security_desc') }}</p>
                            </div>
                        </div>

                        <div class="ps-card">
                            <div class="ps-card-head">
                                <h6 class="ps-card-title"><i class="fa-solid fa-mobile-screen-button txt-green"></i>{{ $t('panel_settings.ps_2fa_title') }}</h6>
                                <p class="ps-card-desc">{{ $t('panel_settings.ps_2fa_desc') }}</p>
                            </div>
                            <div class="ps-card-body">
                                <div class="ps-status-box">
                                    <div class="ps-status-main">
                                        <span class="ps-status-icon" :class="{ on: config.secret }"><i class="fa-solid fa-shield-halved"></i></span>
                                        <div class="ps-status-text">
                                            <div class="ps-status-title-row">
                                                <span>{{ $t('panel_settings.ps_2fa_status') }}</span>
                                                <span v-if="config.secret" class="ps-badge ok">{{ $t('panel_settings.ps_protected') }}</span>
                                                <span v-else class="ps-badge off">{{ $t('panel_settings.ps_not_enabled') }}</span>
                                            </div>
                                            <p class="ps-status-desc">
                                                {{ config.secret ? $t('panel_settings.ps_2fa_bound') : $t('panel_settings.ps_2fa_unbound') }}
                                            </p>
                                        </div>
                                    </div>
                                    <div class="ps-status-actions">
                                        <button type="button" class="btn btn-sm btn-outline-success ps-action-btn" @click="reset2FA">
                                            <i class="fa-solid fa-qrcode"></i>
                                            <span>{{ config.secret ? $t('panel_settings.reset_2fa') : $t('panel_settings.enable_2fa') }}</span>
                                        </button>
                                        <button v-if="config.secret" type="button" class="btn btn-sm btn-outline-danger ps-action-btn" @click="disable2FA">
                                            <i class="fa-solid fa-trash-can"></i>
                                            <span>{{ $t('panel_settings.disable_2fa') }}</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div class="ps-card">
                            <div class="ps-card-head">
                                <h6 class="ps-card-title"><i class="fa-solid fa-stopwatch txt-amber"></i>{{ $t('panel_settings.ps_session_title') }}</h6>
                                <p class="ps-card-desc">{{ $t('panel_settings.ps_session_desc') }}</p>
                            </div>
                            <div class="ps-card-body">
                                <div class="ps-grid">
                                    <div class="ps-field">
                                        <label class="ps-label">{{ $t('panel_settings.session_timeout') }}</label>
                                        <div class="input-group">
                                            <span class="input-group-text ps-addon"><i class="fa-solid fa-clock"></i></span>
                                            <input type="number" class="form-control" v-model.number="config.sessionTimeout" min="1" max="365">
                                            <span class="input-group-text">{{ $t('panel_settings.ps_days') }}</span>
                                        </div>
                                        <p class="ps-hint">{{ $t('panel_settings.ps_session_hint') }}</p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- 3. 账号管理 -->
                    <div v-show="activeSettingsTab === 'account'" class="ps-panel">
                        <div class="ps-panel-head">
                            <span class="ps-panel-icon tone-indigo"><i class="fa-solid fa-user-gear"></i></span>
                            <div class="ps-panel-head-text">
                                <h4>{{ $t('panel_settings.account_mgmt') }}</h4>
                                <p>{{ $t('panel_settings.ps_account_desc') }}</p>
                            </div>
                        </div>

                        <div class="ps-card">
                            <div class="ps-card-head">
                                <h6 class="ps-card-title"><i class="fa-solid fa-id-badge"></i>{{ $t('panel_settings.ps_admin_identity') }}</h6>
                                <p class="ps-card-desc">{{ $t('panel_settings.ps_admin_identity_desc') }}</p>
                            </div>
                            <div class="ps-card-body">
                                <div class="ps-profile">
                                    <div class="ps-avatar">{{ (accountForm.username || 'A').charAt(0).toUpperCase() }}</div>
                                    <div class="ps-profile-info">
                                        <div class="ps-profile-name">
                                            <span>{{ accountForm.username || 'Admin' }}</span>
                                            <span class="ps-role"><i class="fa-solid fa-crown"></i>{{ $t('panel_settings.ps_super_admin') }}</span>
                                            <span class="ps-badge ok">{{ $t('panel_settings.ps_all_privileges') }}</span>
                                        </div>
                                        <p class="ps-profile-desc">{{ $t('panel_settings.ps_admin_perm_desc') }}</p>
                                    </div>
                                </div>
                                <div class="ps-field ps-field-narrow">
                                    <label class="ps-label">{{ $t('panel_settings.admin_user') }}</label>
                                    <div class="input-group">
                                        <span class="input-group-text ps-addon"><i class="fa-solid fa-at"></i></span>
                                        <input type="text" class="form-control" v-model="accountForm.username" :placeholder="$t('panel_settings.ps_admin_user_placeholder')" autocomplete="username">
                                    </div>
                                    <p class="ps-hint">{{ $t('panel_settings.ps_admin_user_hint') }}</p>
                                </div>
                            </div>
                        </div>

                        <div class="ps-card">
                            <div class="ps-card-head">
                                <h6 class="ps-card-title"><i class="fa-solid fa-key txt-amber"></i>{{ $t('panel_settings.ps_change_pass') }}</h6>
                                <p class="ps-card-desc">{{ $t('panel_settings.ps_change_pass_desc') }}</p>
                            </div>
                            <div class="ps-card-body">
                                <div class="ps-grid">
                                    <div class="ps-field span-2">
                                        <label class="ps-label">{{ $t('panel_settings.current_pass') }}</label>
                                        <div class="input-group">
                                            <span class="input-group-text ps-addon"><i class="fa-solid fa-lock"></i></span>
                                            <input :type="showPass.current ? 'text' : 'password'" class="form-control" v-model="accountForm.currentPassword" :placeholder="$t('panel_settings.ps_current_pass_placeholder')" autocomplete="current-password">
                                            <button type="button" class="btn btn-outline-secondary ps-eye-btn" @click="showPass.current = !showPass.current" :aria-label="showPass.current ? $t('panel_settings.ps_hide_pass') : $t('panel_settings.ps_show_pass')">
                                                <i class="fa-solid" :class="showPass.current ? 'fa-eye-slash' : 'fa-eye'"></i>
                                            </button>
                                        </div>
                                        <p class="ps-hint">{{ $t('panel_settings.ps_current_pass_hint') }}</p>
                                    </div>
                                    <div class="ps-field">
                                        <label class="ps-label">{{ $t('panel_settings.new_pass') }}</label>
                                        <div class="input-group">
                                            <span class="input-group-text ps-addon"><i class="fa-solid fa-shield-halved"></i></span>
                                            <input :type="showPass.next ? 'text' : 'password'" class="form-control" v-model="accountForm.newPassword" :placeholder="$t('panel_settings.ps_new_pass_placeholder')" autocomplete="new-password">
                                            <button type="button" class="btn btn-outline-secondary ps-eye-btn" @click="showPass.next = !showPass.next" :aria-label="showPass.next ? $t('panel_settings.ps_hide_pass') : $t('panel_settings.ps_show_pass')">
                                                <i class="fa-solid" :class="showPass.next ? 'fa-eye-slash' : 'fa-eye'"></i>
                                            </button>
                                        </div>
                                        <p class="ps-hint">{{ $t('panel_settings.ps_new_pass_hint') }}</p>
                                    </div>
                                    <div class="ps-field">
                                        <label class="ps-label">{{ $t('panel_settings.confirm_new_pass') }}</label>
                                        <div class="input-group">
                                            <span class="input-group-text ps-addon"><i class="fa-solid fa-check"></i></span>
                                            <input :type="showPass.confirm ? 'text' : 'password'" class="form-control" v-model="accountForm.confirmNewPassword" :placeholder="$t('panel_settings.ps_confirm_pass_placeholder')" autocomplete="new-password">
                                            <button type="button" class="btn btn-outline-secondary ps-eye-btn" @click="showPass.confirm = !showPass.confirm" :aria-label="showPass.confirm ? $t('panel_settings.ps_hide_pass') : $t('panel_settings.ps_show_pass')">
                                                <i class="fa-solid" :class="showPass.confirm ? 'fa-eye-slash' : 'fa-eye'"></i>
                                            </button>
                                        </div>
                                        <p class="ps-hint">{{ $t('panel_settings.ps_confirm_pass_hint') }}</p>
                                    </div>
                                </div>
                            </div>
                            <div class="ps-card-foot">
                                <button type="button" class="btn btn-primary ps-action-btn ps-action-primary" @click="updateAccount" :disabled="updatingAccount">
                                    <span v-if="updatingAccount" class="spinner-border spinner-border-sm"></span>
                                    <i v-else class="fa-solid fa-user-check"></i>
                                    <span>{{ $t('panel_settings.ps_save_account') }}</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <!-- 4. 集成与回调 -->
                    <div v-show="activeSettingsTab === 'integrations'" class="ps-panel">
                        <div class="ps-panel-head">
                            <span class="ps-panel-icon tone-cyan"><i class="fa-solid fa-link"></i></span>
                            <div class="ps-panel-head-text">
                                <h4>{{ $t('panel_settings.integrations') || $t('panel_settings.ps_integrations') }}</h4>
                                <p>{{ $t('panel_settings.ps_integrations_desc') }}</p>
                            </div>
                        </div>

                        <div class="ps-card">
                            <div class="ps-card-head">
                                <h6 class="ps-card-title"><i class="fa-solid fa-envelope-open-text txt-amber"></i>{{ $t('panel_settings.ps_webhook_title') }}</h6>
                                <p class="ps-card-desc">{{ $t('panel_settings.ps_webhook_desc') }}</p>
                            </div>
                            <div class="ps-card-body">
                                <div class="ps-field">
                                    <label class="ps-label">{{ $t('panel_settings.webhook_urls') || 'Webhook 接收端点 (每行一个)' }}</label>
                                    <textarea class="form-control font-monospace" rows="5" v-model="webhookText" placeholder="https://example.com/api/webhook&#10;https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."></textarea>
                                    <p class="ps-hint">{{ $t('panel_settings.ps_webhook_hint') }}</p>
                                </div>
                            </div>
                        </div>

                        <div class="ps-card">
                            <div class="ps-card-head">
                                <h6 class="ps-card-title"><i class="fa-solid fa-robot txt-cyan"></i>{{ $t('panel_settings.ai_settings') }}</h6>
                                <p class="ps-card-desc">{{ $t('panel_settings.ps_ai_desc') }}</p>
                            </div>
                            <div class="ps-card-body">
                                <div class="ps-grid">
                                    <div class="ps-field">
                                        <label class="ps-label">{{ $t('panel_settings.ai_endpoint') }}</label>
                                        <input type="text" class="form-control" v-model="config.aiEndpoint" :placeholder="$t('panel_settings.ai_endpoint_desc')">
                                        <p class="ps-hint">{{ $t('panel_settings.ps_ai_endpoint_hint') }}</p>
                                    </div>
                                    <div class="ps-field">
                                        <label class="ps-label">{{ $t('panel_settings.ai_model') }}</label>
                                        <input type="text" class="form-control" v-model="config.aiModel" :placeholder="$t('panel_settings.ai_model_placeholder')">
                                        <p class="ps-hint">{{ $t('panel_settings.ps_ai_model_hint') }}</p>
                                    </div>
                                    <div class="ps-field span-2">
                                        <label class="ps-label">{{ $t('panel_settings.ai_key') }}</label>
                                        <input type="password" class="form-control" v-model="config.aiKey" :placeholder="$t('panel_settings.ai_key_desc')" autocomplete="off">
                                        <p class="ps-hint">{{ $t('panel_settings.ps_ai_key_hint') }}</p>
                                    </div>
                                </div>
                            </div>
                            <div class="ps-card-foot">
                                <button type="button" class="btn btn-outline-info btn-sm ps-action-btn" @click="testAI" :disabled="testingAI">
                                    <span v-if="testingAI" class="spinner-border spinner-border-sm"></span>
                                    <i v-else class="fa-solid fa-vial"></i>
                                    <span>{{ $t('panel_settings.ai_test') }}</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <!-- 5. 外观自定义 -->
                    <div v-show="activeSettingsTab === 'appearance'" class="ps-panel">
                        <div class="ps-panel-head">
                            <span class="ps-panel-icon tone-pink"><i class="fa-solid fa-palette"></i></span>
                            <div class="ps-panel-head-text">
                                <h4>{{ $t('panel_settings.appearance') }}</h4>
                                <p>{{ $t('panel_settings.ps_appearance_desc') }}</p>
                            </div>
                        </div>

                        <div class="ps-subtabs">
                            <button v-for="tab in appearanceTabs" :key="tab.id" type="button" class="ps-subtab"
                                :class="{ active: activeAppearanceTab === tab.id }"
                                @click="activeAppearanceTab = tab.id">
                                <i class="fa-solid" :class="tab.icon"></i>
                                <span>{{ $t(tab.labelKey) }}</span>
                            </button>
                        </div>

                        <div class="ps-card">
                            <div class="ps-card-body">
                                <div class="ps-appearance">
                                    <!-- 左侧控制 -->
                                    <div class="ps-appearance-controls">
                                        <template v-if="activeAppearanceTab === 'general'">
                                            <div class="ps-upload-field">
                                                <div class="ps-upload-thumb">
                                                    <img v-if="appearance.logoPreview" :src="appearance.logoPreview" alt="Logo">
                                                    <i v-else class="fa-solid fa-image"></i>
                                                </div>
                                                <div class="ps-upload-body">
                                                    <div class="ps-upload-title">{{ $t('panel_settings.custom_logo') }}</div>
                                                    <div class="ps-upload-actions">
                                                        <button type="button" class="btn btn-sm btn-outline-primary" @click="triggerLogoUpload">
                                                            <i class="fa-solid fa-upload"></i>{{ $t('panel_settings.upload') }}
                                                        </button>
                                                        <button v-if="appearance.logoPreview" type="button" class="btn btn-sm btn-outline-danger" @click="removeLogo" :title="$t('panel_settings.ps_remove_logo')">
                                                            <i class="fa-solid fa-trash"></i>
                                                        </button>
                                                    </div>
                                                    <p class="ps-hint">{{ $t('panel_settings.logo_desc') }}</p>
                                                </div>
                                            </div>
                                            <input type="file" ref="logoInput" class="d-none" accept="image/*" @change="handleLogoUpload">

                                            <div class="ps-upload-field">
                                                <div class="ps-upload-thumb">
                                                    <img v-if="appearance.bgPreview" :src="appearance.bgPreview" alt="背景" style="object-fit:cover;">
                                                    <i v-else class="fa-solid fa-panorama"></i>
                                                </div>
                                                <div class="ps-upload-body">
                                                    <div class="ps-upload-title">{{ $t('panel_settings.background_image') }}</div>
                                                    <div class="ps-upload-actions">
                                                        <button type="button" class="btn btn-sm btn-outline-primary" @click="triggerBgUpload">
                                                            <i class="fa-solid fa-upload"></i>{{ $t('panel_settings.upload') }}
                                                        </button>
                                                        <button v-if="appearance.bgPreview" type="button" class="btn btn-sm btn-outline-danger" @click="removeBackground" :title="$t('panel_settings.ps_remove_bg')">
                                                            <i class="fa-solid fa-trash"></i>
                                                        </button>
                                                    </div>
                                                    <p class="ps-hint">{{ $t('panel_settings.background_desc') }}</p>
                                                </div>
                                            </div>
                                            <input type="file" ref="bgInput" class="d-none" accept="image/*" @change="handleBgUpload">
                                        </template>

                                        <template v-else-if="activeAppearanceTab === 'login'">
                                            <div class="ps-slider-row">
                                                <div class="ps-slider-head">
                                                    <span class="ps-slider-label">{{ $t('panel_settings.login_opacity') }}</span>
                                                    <span class="ps-slider-val">{{ Math.round(appearance.loginOpacity * 100) }}%</span>
                                                </div>
                                                <input type="range" class="form-range" v-model.number="appearance.loginOpacity" min="0.3" max="1" step="0.05">
                                                <p class="ps-hint">{{ $t('panel_settings.ps_login_opacity_hint') }}</p>
                                            </div>
                                        </template>

                                        <template v-else-if="activeAppearanceTab === 'instance-list'">
                                            <div class="ps-slider-row">
                                                <div class="ps-slider-head">
                                                    <span class="ps-slider-label">{{ $t('panel_settings.instance_opacity') }}</span>
                                                    <span class="ps-slider-val">{{ Math.round(appearance.instanceOpacity * 100) }}%</span>
                                                </div>
                                                <input type="range" class="form-range" v-model.number="appearance.instanceOpacity" min="0.3" max="1" step="0.05">
                                                <p class="ps-hint">{{ $t('panel_settings.ps_instance_opacity_hint') }}</p>
                                            </div>
                                        </template>

                                        <template v-else-if="activeAppearanceTab === 'instance-detail'">
                                            <div class="ps-slider-row">
                                                <div class="ps-slider-head">
                                                    <span class="ps-slider-label">{{ $t('panel_settings.sidebar_opacity') }}</span>
                                                    <span class="ps-slider-val">{{ Math.round(appearance.sidebarOpacity * 100) }}%</span>
                                                </div>
                                                <input type="range" class="form-range" v-model.number="appearance.sidebarOpacity" min="0.3" max="1" step="0.05">
                                            </div>
                                            <div class="ps-slider-row">
                                                <div class="ps-slider-head">
                                                    <span class="ps-slider-label">{{ $t('panel_settings.content_opacity') }}</span>
                                                    <span class="ps-slider-val">{{ Math.round(appearance.contentOpacity * 100) }}%</span>
                                                </div>
                                                <input type="range" class="form-range" v-model.number="appearance.contentOpacity" min="0.3" max="1" step="0.05">
                                            </div>
                                            <div class="ps-slider-row mb-0">
                                                <div class="ps-slider-head">
                                                    <span class="ps-slider-label">{{ $t('panel_settings.card_opacity') }}</span>
                                                    <span class="ps-slider-val">{{ Math.round(appearance.cardOpacity * 100) }}%</span>
                                                </div>
                                                <input type="range" class="form-range" v-model.number="appearance.cardOpacity" min="0.3" max="1" step="0.05">
                                            </div>
                                        </template>

                                        <template v-else>
                                            <p class="ps-hint ps-other-desc">{{ $t('panel_settings.other_interfaces_desc') }}</p>
                                            <div class="ps-slider-row">
                                                <div class="ps-slider-head">
                                                    <span class="ps-slider-label">{{ $t('panel_settings.sidebar_opacity') }}</span>
                                                    <span class="ps-slider-val">{{ Math.round(appearance.sidebarOpacity * 100) }}%</span>
                                                </div>
                                                <input type="range" class="form-range" v-model.number="appearance.sidebarOpacity" min="0.3" max="1" step="0.05">
                                            </div>
                                            <div class="ps-slider-row">
                                                <div class="ps-slider-head">
                                                    <span class="ps-slider-label">{{ $t('panel_settings.content_opacity') }}</span>
                                                    <span class="ps-slider-val">{{ Math.round(appearance.contentOpacity * 100) }}%</span>
                                                </div>
                                                <input type="range" class="form-range" v-model.number="appearance.contentOpacity" min="0.3" max="1" step="0.05">
                                            </div>
                                            <div class="ps-slider-row mb-0">
                                                <div class="ps-slider-head">
                                                    <span class="ps-slider-label">{{ $t('panel_settings.card_opacity') }}</span>
                                                    <span class="ps-slider-val">{{ Math.round(appearance.cardOpacity * 100) }}%</span>
                                                </div>
                                                <input type="range" class="form-range" v-model.number="appearance.cardOpacity" min="0.3" max="1" step="0.05">
                                            </div>
                                        </template>
                                    </div>

                                    <!-- 右侧实时预览 -->
                                    <div class="ps-appearance-preview">
                                        <div class="ps-preview-label"><i class="fa-solid fa-eye"></i>{{ $t('panel_settings.appearance_preview') }}</div>
                                        <div class="ps-preview">
                                            <div v-if="appearance.bgPreview" class="ps-preview-bg" :style="{ backgroundImage: 'url(' + appearance.bgPreview + ')' }"></div>

                                            <div v-if="activeAppearanceTab === 'login'" class="ps-mock ps-mock-login">
                                                <div class="ps-mock-login-card" :style="{ opacity: appearance.loginOpacity }">
                                                    <div class="ps-mock-login-avatar"></div>
                                                    <div class="ps-mock-line w-50 mx-auto mb-2"></div>
                                                    <div class="ps-mock-field"></div>
                                                    <div class="ps-mock-field"></div>
                                                    <div class="ps-mock-btn"></div>
                                                </div>
                                            </div>

                                            <div v-else-if="activeAppearanceTab === 'instance-list'" class="ps-mock ps-mock-list" :style="{ opacity: appearance.instanceOpacity }">
                                                <div class="ps-mock-list-bar"></div>
                                                <div class="ps-mock-list-grid">
                                                    <div v-for="i in 3" :key="i" class="ps-mock-list-card">
                                                        <div class="ps-mock-line w-50 mb-2"></div>
                                                        <div class="ps-mock-line w-80"></div>
                                                    </div>
                                                </div>
                                            </div>

                                            <div v-else-if="activeAppearanceTab === 'other'" class="ps-mock">
                                                <div class="ps-mock-sidebar" :style="{ opacity: appearance.sidebarOpacity }">
                                                    <div class="ps-mock-logo"><span class="ps-mock-logo-dot"></span><span class="ps-mock-line w-60"></span></div>
                                                    <div class="ps-mock-nav">
                                                        <div v-for="i in 4" :key="i" class="ps-mock-nav-item" :class="{ active: i === 1 }">
                                                            <span class="ps-mock-ico"></span><span class="ps-mock-line w-60"></span>
                                                        </div>
                                                    </div>
                                                </div>
                                                <div class="ps-mock-content" :style="{ opacity: appearance.contentOpacity }">
                                                    <div class="ps-mock-ext-card" :style="{ opacity: appearance.cardOpacity }">
                                                        <i class="fa-solid fa-puzzle-piece"></i>
                                                        <div class="ps-mock-line w-50 mx-auto mt-2"></div>
                                                        <div class="ps-mock-line w-70 mx-auto mt-1"></div>
                                                    </div>
                                                </div>
                                            </div>

                                            <div v-else class="ps-mock">
                                                <div class="ps-mock-sidebar" :style="{ opacity: appearance.sidebarOpacity }">
                                                    <div class="ps-mock-logo"><span class="ps-mock-logo-dot"></span><span class="ps-mock-line w-60"></span></div>
                                                    <div class="ps-mock-nav">
                                                        <div v-for="i in 5" :key="i" class="ps-mock-nav-item" :class="{ active: i === 1 }">
                                                            <span class="ps-mock-ico"></span><span class="ps-mock-line w-60"></span>
                                                        </div>
                                                    </div>
                                                </div>
                                                <div class="ps-mock-content" :style="{ opacity: appearance.contentOpacity }">
                                                    <div class="ps-mock-card" :style="{ opacity: appearance.cardOpacity }">
                                                        <div class="ps-mock-line w-40 mb-2"></div>
                                                        <div class="ps-mock-line w-100 mb-1"></div>
                                                        <div class="ps-mock-line w-75"></div>
                                                    </div>
                                                    <div class="ps-mock-card" :style="{ opacity: appearance.cardOpacity }">
                                                        <div class="ps-mock-line w-30 mb-2"></div>
                                                        <div class="ps-mock-line w-90 mb-1"></div>
                                                        <div class="ps-mock-line w-60"></div>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- 5.5 远程调试 -->
                    <div v-show="activeSettingsTab === 'remote_debug'" class="ps-panel">
                        <div class="ps-panel-head">
                            <span class="ps-panel-icon tone-blue"><i class="fa-solid fa-plug-circle-bolt"></i></span>
                            <div class="ps-panel-head-text">
                                <h4>远程调试</h4>
                                <p>通过独立令牌远程访问卷轴调试 API，用于卷轴开发者的实机测试与自动化巡检</p>
                            </div>
                        </div>
                        <div class="ps-card">
                            <div class="ps-card-head">
                                <h6 class="ps-card-title"><i class="fa-solid fa-bug"></i>远程调试访问</h6>
                                <p class="ps-card-desc">启用后，外部工具可携带 <code>X-Remote-Debug-Token</code> 请求头调用 <code>/api/remote-debug/*</code>，查看兼容层与卷轴运行遥测、注入语义事件、模拟玩家聊天。令牌拥有当前面板卷轴调试的读写权限，请勿泄露；不使用时可随时关闭。</p>
                            </div>
                            <div class="ps-card-body" style="display:flex; flex-direction:column; gap:14px;">
                                <div class="ps-field" style="display:flex; justify-content:space-between; align-items:center; gap:12px;">
                                    <div>
                                        <label class="ps-label mb-0">启用远程调试</label>
                                        <p class="ps-hint mb-0">关闭后所有远程调试 API 返回 403</p>
                                    </div>
                                    <div class="form-check form-switch m-0">
                                        <input class="form-check-input cursor-pointer" type="checkbox" v-model="remoteDebug.enabled"
                                            @change="saveRemoteDebugEnabled" :disabled="remoteDebug.saving">
                                    </div>
                                </div>
                                <div class="ps-field">
                                    <label class="ps-label">调试令牌 (Header: X-Remote-Debug-Token)</label>
                                    <div class="input-group">
                                        <input class="form-control font-monospace" :type="remoteDebug.showToken ? 'text' : 'password'"
                                            :value="remoteDebug.token" readonly style="font-size:0.78rem;">
                                        <button type="button" class="btn btn-outline-secondary" @click="remoteDebug.showToken = !remoteDebug.showToken" :title="remoteDebug.showToken ? '隐藏' : '显示'">
                                            <i class="fa-solid" :class="remoteDebug.showToken ? 'fa-eye-slash' : 'fa-eye'"></i>
                                        </button>
                                        <button type="button" class="btn btn-outline-primary" @click="copyRemoteDebugToken" :disabled="!remoteDebug.token">
                                            <i class="fa-solid fa-copy"></i><span class="d-none d-md-inline ms-1">复制</span>
                                        </button>
                                        <button type="button" class="btn btn-outline-danger" @click="regenerateRemoteDebugToken" :disabled="remoteDebug.saving">
                                            <i class="fa-solid fa-rotate"></i><span class="d-none d-md-inline ms-1">重新生成</span>
                                        </button>
                                    </div>
                                    <p class="ps-hint">重新生成后旧令牌立即失效；保存后无需重启面板。</p>
                                </div>
                                <div class="ps-field">
                                    <label class="ps-label">API 基址</label>
                                    <input class="form-control font-monospace" readonly :value="remoteDebugBaseUrl" style="font-size:0.78rem;">
                                    <p class="ps-hint mb-0">端点：<code>/info</code>、<code>/instances/:instanceId/state</code>、<code>/instances/:instanceId/emit</code>、<code>/instances/:instanceId/chat</code>、<code>/instances/:instanceId/clear</code></p>
                                    <p class="ps-hint mb-0" style="word-break:break-all;">示例：<code>curl -H "X-Remote-Debug-Token: &lt;token&gt;" {{ remoteDebugBaseUrl }}/instances/default/state</code></p>
                                </div>
                                <div class="ps-field" style="display:flex; gap:8px; align-items:center;">
                                    <button type="button" class="btn btn-outline-primary btn-sm" @click="loadRemoteDebug" :disabled="remoteDebug.loading">
                                        <i class="fa-solid fa-rotate me-1"></i>刷新令牌状态
                                    </button>
                                    <span v-if="remoteDebug.savedAt" class="small text-success">已保存 {{ formatRemoteDebugTime(remoteDebug.savedAt) }}</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- 6. 子账号管理 -->
                    <div v-show="activeSettingsTab === 'subaccounts'" class="ps-panel">
                        <div class="ps-panel-head">
                            <span class="ps-panel-icon tone-green"><i class="fa-solid fa-users-gear"></i></span>
                            <div class="ps-panel-head-text">
                                <h4>{{ $t('panel_settings.ps_subaccounts') }}</h4>
                                <p>{{ $t('panel_settings.ps_subaccounts_desc') }}</p>
                            </div>
                            <div class="ps-panel-head-actions">
                                <button type="button" class="btn btn-primary btn-sm ps-action-btn ps-action-primary" @click="openCreateUserModal">
                                    <i class="fa-solid fa-user-plus"></i><span>{{ $t('panel_settings.ps_new_subaccount') }}</span>
                                </button>
                            </div>
                        </div>

                        <div v-if="users.length === 0" class="ps-empty">
                            <i class="fa-solid fa-users"></i>
                            <p class="mb-0">{{ $t('panel_settings.ps_no_subaccounts') }}</p>
                        </div>

                        <div v-else class="ps-user-grid">
                            <div v-for="user in users" :key="user.username" class="ps-user-card">
                                <div class="ps-user-head">
                                    <div class="ps-user-avatar">{{ (user.username || 'U').charAt(0).toUpperCase() }}</div>
                                    <div class="ps-user-meta">
                                        <div class="ps-user-name" :title="user.username">{{ user.username }}</div>
                                        <div class="ps-user-badges">
                                            <span class="ps-badge off">{{ $t('panel_settings.ps_subaccount_badge') }}</span>
                                            <span v-if="user.has2FA" class="ps-badge ok"><i class="fa-solid fa-shield-halved"></i>{{ $t('panel_settings.ps_2fa_bound_badge') }}</span>
                                            <span v-else class="ps-badge warn">{{ $t('panel_settings.ps_2fa_off_badge') }}</span>
                                        </div>
                                    </div>
                                </div>
                                <div>
                                    <div class="ps-user-perms-label">{{ $t('panel_settings.ps_permissions_label') }}</div>
                                    <div v-if="user.permissions.length" class="ps-perm-chips">
                                        <span v-for="p in user.permissions" :key="p" class="ps-perm-chip" :title="permissionOptions[p] || p">{{ translatePermission(p) }}</span>
                                    </div>
                                    <div v-else class="ps-no-perms">{{ $t('panel_settings.ps_no_perms') }}</div>
                                </div>
                                <div class="ps-user-actions">
                                    <button type="button" class="btn btn-outline-primary" @click="openEditUserModal(user)">
                                        <i class="fa-solid fa-pen-to-square"></i><span>{{ $t('common.edit') }}</span>
                                    </button>
                                    <button type="button" class="btn btn-outline-danger" @click="deleteUser(user.username)">
                                        <i class="fa-solid fa-trash-can"></i><span>{{ $t('common.delete') }}</span>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                </div>
            </section>
        </div>

        <!-- 子账号 新建/编辑 弹窗 -->
        <Teleport to="body">
            <div class="modal fade ps-modal" id="userModal" tabindex="-1" aria-hidden="true">
                <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable" style="max-width: 520px;">
                    <div class="modal-content">
                        <div class="modal-header">
                            <h5 class="modal-title">
                                <i class="fa-solid me-2" :class="isEditingUser ? 'fa-user-gear' : 'fa-user-plus'"></i>
                                {{ isEditingUser ? $t('panel_settings.ps_edit_subaccount') : $t('panel_settings.ps_new_subaccount') }}
                            </h5>
                            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                        </div>
                        <div class="modal-body">
                            <form @submit.prevent="saveUser">
                                <div class="mb-3">
                                    <label class="ps-label">{{ $t('panel_settings.ps_username') }}</label>
                                    <input type="text" class="form-control" v-model="userForm.username" :disabled="isEditingUser" required :placeholder="$t('panel_settings.ps_username_placeholder')" autocomplete="off">
                                </div>
                                <div class="mb-3">
                                    <label class="ps-label">{{ $t('panel_settings.ps_password') }} {{ isEditingUser ? $t('panel_settings.ps_leave_blank_pass') : '' }}</label>
                                    <input type="password" class="form-control" v-model="userForm.password" :required="!isEditingUser" :placeholder="$t('panel_settings.ps_password_placeholder')" autocomplete="new-password">
                                </div>
                                <div class="mb-3">
                                    <label class="ps-label">{{ $t('panel_settings.ps_permission_config') }}</label>
                                    <div class="ps-perm-grid">
                                        <div v-for="(label, value) in permissionOptions" :key="value" class="ps-perm-option">
                                            <input class="form-check-input" type="checkbox" :id="'perm_' + value" :value="value" v-model="userForm.permissions">
                                            <label :for="'perm_' + value">{{ label }}</label>
                                        </div>
                                    </div>
                                </div>
                                <div class="mb-4">
                                    <div class="ps-switch-row">
                                        <div>
                                            <div class="ps-switch-title">{{ $t('panel_settings.ps_enable_2fa') }}</div>
                                            <p class="ps-hint mb-0">{{ $t('panel_settings.ps_enable_2fa_hint') }}</p>
                                        </div>
                                        <div class="form-check form-switch m-0">
                                            <input class="form-check-input" type="checkbox" role="switch" id="enable2FASwitch" v-model="userForm.enable2FA" @change="handle2FAToggle">
                                        </div>
                                    </div>
                                    <div v-if="userForm.enable2FA && userForm.tempQR" class="ps-qr-box">
                                        <p class="ps-hint mb-2">{{ $t('panel_settings.ps_scan_qr_hint') }}</p>
                                        <img :src="userForm.tempQR" class="border rounded-3 bg-white p-2 mb-2" style="width:150px;height:150px;">
                                        <div class="small fw-semibold text-secondary user-select-all">{{ $t('panel_settings.ps_secret_label') }} {{ userForm.tempSecret }}</div>
                                    </div>
                                </div>
                                <div class="d-flex gap-2 justify-content-end">
                                    <button type="button" class="btn btn-outline-secondary px-4" data-bs-dismiss="modal">{{ $t('common.cancel') }}</button>
                                    <button type="submit" class="btn btn-primary px-4" :disabled="savingUser">
                                        <span v-if="savingUser" class="spinner-border spinner-border-sm me-1"></span>
                                        <span>{{ $t('common.save') }}</span>
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            </div>
        </Teleport>
    </div>
    `,
    setup() {
        const { proxy } = getCurrentInstance();
        const $t = proxy.$t;

        const loading = ref(true);
        const saving = ref(false);
        const testingAI = ref(false);
        const updatingAccount = ref(false);
        const accountForm = reactive({
            username: '',
            currentPassword: '',
            newPassword: '',
            confirmNewPassword: ''
        });

        const showPass = reactive({
            current: false,
            next: false,
            confirm: false
        });

        const config = reactive({
            host: '0.0.0.0',
            port: 3000,
            defaultLang: 'zh',
            theme: 'auto',
            consoleInfoPosition: 'top',
            jarName: '',
            javaArgs: [],
            webhooks: [],
            secret: '',
            sessionTimeout: 7,
            maxLogHistory: 1000,
            monitorInterval: 2000,
            aiEndpoint: '',
            aiKey: '',
            aiModel: '',
            githubProxy: ''
        });

        const lanIps = ref([]);
        const javaArgsText = ref('');
        const webhookText = ref('');
        const jars = ref([]);
        const instances = ref([]);
        const javaList = ref([]);

        const logoInput = ref(null);
        const bgInput = ref(null);
        const appearance = reactive({
            logoPreview: '',
            bgPreview: '',
            sidebarOpacity: 1,
            contentOpacity: 1,
            cardOpacity: 1,
            loginOpacity: 1,
            instanceOpacity: 1
        });

        const activeAppearanceTab = ref('general');
        const appearanceTabs = [
            { id: 'general', icon: 'fa-palette', labelKey: 'panel_settings.tab_general' },
            { id: 'login', icon: 'fa-right-to-bracket', labelKey: 'panel_settings.tab_login' },
            { id: 'instance-list', icon: 'fa-server', labelKey: 'panel_settings.tab_instance_list' },
            { id: 'instance-detail', icon: 'fa-terminal', labelKey: 'panel_settings.tab_instance_detail' },
            { id: 'other', icon: 'fa-puzzle-piece', labelKey: 'panel_settings.tab_other' }
        ];

        const settingsTabs = computed(() => {
            const tabs = [
                { id: 'basic', label: $t('panel_settings.basic') || '基本设置', icon: 'fa-sliders' },
                { id: 'security', label: $t('panel_settings.security') || '安全与认证', icon: 'fa-shield-halved' },
                { id: 'account', label: $t('panel_settings.account_mgmt') || '账户管理', icon: 'fa-user-gear' },
                { id: 'integrations', label: $t('panel_settings.integrations') || '集成与回调', icon: 'fa-link' },
                { id: 'remote_debug', label: '远程调试', icon: 'fa-plug-circle-bolt' },
                { id: 'appearance', label: $t('panel_settings.appearance') || '个性化外观', icon: 'fa-palette' }
            ];
            if (!store.auth.isSubAccount) {
                tabs.push({ id: 'subaccounts', label: $t('panel_settings.ps_subaccounts'), icon: 'fa-users-gear' });
            }
            return tabs;
        });

        const activeSettingsTab = ref('basic');
        const contentRef = ref(null);
        const showHeaderSave = computed(() => ['basic', 'security', 'integrations', 'appearance'].includes(activeSettingsTab.value));
        const switchSettingsTab = (id) => {
            activeSettingsTab.value = id;
            nextTick(() => {
                if (contentRef.value) contentRef.value.scrollTop = 0;
            });
        };

        const githubProxyPresets = [
            { url: '', label: $t('panel_settings.ps_no_proxy'), tag: $t('panel_settings.ps_tag_direct') },
            { url: 'https://hk.gh-proxy.org', label: 'hk.gh-proxy.org', tag: $t('panel_settings.ps_tag_hk') },
            { url: 'https://ghfast.top', label: 'ghfast.top', tag: $t('panel_settings.ps_tag_recommend') },
            { url: 'https://ghproxy.net', label: 'ghproxy.net', tag: $t('panel_settings.ps_tag_stable') },
            { url: 'https://gh.ddlc.top', label: 'gh.ddlc.top', tag: $t('panel_settings.ps_tag_edge') },
            { url: 'https://hub.gitmirror.com', label: 'hub.gitmirror.com', tag: $t('panel_settings.ps_tag_accelerate') },
            { url: 'https://mirror.ghproxy.com', label: 'mirror.ghproxy.com', tag: $t('panel_settings.ps_tag_classic') }
        ];

        const triggerLogoUpload = () => logoInput.value.click();
        const triggerBgUpload = () => bgInput.value.click();

        const handleLogoUpload = async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const formData = new FormData();
                formData.append('file', file);
                formData.append('type', 'logo');
                await api.post('/api/appearance/upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
                appearance.logoPreview = '/api/appearance/logo?t=' + Date.now();
                showToast($t('panel_settings.upload_success'), 'success');
            } catch (err) {
                showToast($t('common.error') + ': ' + (err.response?.data?.error || err.message), 'danger');
            }
            e.target.value = '';
        };

        const handleBgUpload = async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const formData = new FormData();
                formData.append('file', file);
                formData.append('type', 'background');
                await api.post('/api/appearance/upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
                appearance.bgPreview = '/api/appearance/background?t=' + Date.now();
                showToast($t('panel_settings.upload_success'), 'success');
            } catch (err) {
                showToast($t('common.error') + ': ' + (err.response?.data?.error || err.message), 'danger');
            }
            e.target.value = '';
        };

        const removeLogo = async () => {
            try {
                await api.delete('/api/appearance/upload', { data: { type: 'logo' } });
                appearance.logoPreview = '';
                showToast($t('common.success'), 'success');
            } catch (err) {
                showToast($t('common.error'), 'danger');
            }
        };

        const removeBackground = async () => {
            try {
                await api.delete('/api/appearance/upload', { data: { type: 'background' } });
                appearance.bgPreview = '';
                showToast($t('common.success'), 'success');
            } catch (err) {
                showToast($t('common.error'), 'danger');
            }
        };

        const loadAppearance = async () => {
            try {
                const res = await api.get('/api/appearance/config');
                const cfg = res.data || {};
                appearance.logoPreview = cfg.hasLogo ? '/api/appearance/logo?t=' + Date.now() : '';
                appearance.bgPreview = cfg.hasBackground ? '/api/appearance/background?t=' + Date.now() : '';
            } catch (_) { }
        };

        const loadJars = async () => {
            try {
                const res = await api.get('/api/panel/jars');
                jars.value = res.data;
            } catch (e) {
                console.error('Failed to load jars:', e);
            }
        };



        const loadInstances = async () => {
            try {
                const res = await api.get('/api/instances/list');
                instances.value = res.data.instances || res.data;
            } catch (e) { }
        };

        const loadJavaList = async () => {
            try {
                const res = await api.get('/api/java/installed');
                javaList.value = res.data;
            } catch (e) { }
        };





        const remoteDebug = reactive({
            enabled: false,
            token: '',
            showToken: false,
            saving: false,
            loading: false,
            savedAt: 0
        });
        const remoteDebugBaseUrl = computed(() => `${window.location.origin}/api/remote-debug`);
        const formatRemoteDebugTime = (ts) => {
            try { return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false }); } catch (_) { return ''; }
        };
        const applyRemoteDebugState = (data) => {
            if (!data) return;
            remoteDebug.enabled = !!data.enabled;
            if (typeof data.token === 'string') remoteDebug.token = data.token;
        };
        const loadRemoteDebug = async () => {
            if (store.auth.isSubAccount) return;
            remoteDebug.loading = true;
            try {
                const res = await api.get('/api/panel/remote-debug');
                applyRemoteDebugState(res.data);
            } catch (_) {} finally {
                remoteDebug.loading = false;
            }
        };
        const saveRemoteDebugEnabled = async () => {
            if (remoteDebug.saving) return;
            remoteDebug.saving = true;
            try {
                const res = await api.post('/api/panel/remote-debug', { enabled: !!remoteDebug.enabled });
                applyRemoteDebugState(res.data);
                remoteDebug.savedAt = Date.now();
                showToast(remoteDebug.enabled ? '远程调试已启用' : '远程调试已关闭', 'success');
            } catch (err) {
                remoteDebug.enabled = !remoteDebug.enabled;
                showToast(err.response?.data?.error || '保存远程调试设置失败', 'danger');
            } finally { remoteDebug.saving = false; }
        };
        const regenerateRemoteDebugToken = () => {
            openModal({
                title: '重新生成远程调试令牌',
                message: '重新生成后旧令牌将立即失效，确定继续吗？',
                callback: async () => {
                    remoteDebug.saving = true;
                    try {
                        const res = await api.post('/api/panel/remote-debug', { enabled: !!remoteDebug.enabled, regenerateToken: true });
                        applyRemoteDebugState(res.data);
                        remoteDebug.savedAt = Date.now();
                        showToast('已重新生成远程调试令牌', 'success');
                    } catch (err) {
                        showToast(err.response?.data?.error || '生成失败', 'danger');
                    } finally { remoteDebug.saving = false; }
                }
            });
        };
        const copyRemoteDebugToken = async () => {
            const text = remoteDebug.token || '';
            if (!text) return;
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
                else throw new Error('clipboard unavailable');
                showToast('调试令牌已复制', 'success');
            } catch (_) {
                showToast('复制失败，请手动选中复制', 'warning');
            }
        };

        const loadConfig = async () => {
            try {
                loading.value = true;
                const res = await api.get('/api/panel/config');
                Object.assign(config, res.data);
                if (res.data.lanIps) {
                    lanIps.value = res.data.lanIps;
                }
                accountForm.username = res.data.username || 'admin';
                javaArgsText.value = (config.javaArgs || []).join('\n');
                webhookText.value = (config.webhooks || []).join('\n');

                if (res.data.appearance) {
                    appearance.sidebarOpacity = res.data.appearance.sidebarOpacity ?? 1;
                    appearance.contentOpacity = res.data.appearance.contentOpacity ?? 1;
                    appearance.cardOpacity = res.data.appearance.cardOpacity ?? 1;
                    appearance.loginOpacity = res.data.appearance.loginOpacity ?? 1;
                    appearance.instanceOpacity = res.data.appearance.instanceOpacity ?? 1;
                }

                const currentTheme = localStorage.getItem('theme');
                const currentLang = localStorage.getItem('lang');

                if (currentTheme && config.theme !== currentTheme && config.theme === 'auto') {
                    config.theme = currentTheme;
                }
                if (currentLang && config.defaultLang !== currentLang) {
                    config.defaultLang = currentLang;
                }
            } catch (e) {
                showToast($t('common.error') + ': ' + (e.response?.data?.error || e.message), 'danger');
            } finally {
                loading.value = false;
            }
        };

        const saveConfig = async () => {
            try {
                saving.value = true;
                config.javaArgs = javaArgsText.value.split('\n').map(s => s.trim()).filter(s => s);
                config.webhooks = webhookText.value.split('\n').map(s => s.trim()).filter(s => s);
                config.appearance = {
                    sidebarOpacity: appearance.sidebarOpacity,
                    contentOpacity: appearance.contentOpacity,
                    cardOpacity: appearance.cardOpacity,
                    loginOpacity: appearance.loginOpacity,
                    instanceOpacity: appearance.instanceOpacity
                };
                const res = await api.post('/api/panel/config', config);

                if (res.data.success) {
                    if (config.theme && config.theme !== 'auto') {
                        document.documentElement.setAttribute('data-bs-theme', config.theme);
                        localStorage.setItem('theme', config.theme);
                    }
                    if (config.defaultLang) {
                        const { store } = await import('../store.js');
                        store.lang = config.defaultLang;
                        localStorage.setItem('lang', config.defaultLang);
                    }

                    // Sync consoleInfoPosition to global store immediately
                    const { store } = await import('../store.js');
                    store.consoleInfoPosition = config.consoleInfoPosition;

                    Object.assign(savedAppearance, {
                        sidebarOpacity: appearance.sidebarOpacity,
                        contentOpacity: appearance.contentOpacity,
                        cardOpacity: appearance.cardOpacity,
                        loginOpacity: appearance.loginOpacity,
                        instanceOpacity: appearance.instanceOpacity
                    });

                    showToast($t('panel_settings.save_success'), 'success');

                    openModal({
                        title: $t('panel_settings.restart_required'),
                        message: $t('panel_settings.restart_confirm'),
                        callback: async () => {
                            try {
                                const currentPort = window.location.port || '80';
                                const newPort = config.port.toString();
                                const portChanged = currentPort !== newPort;
                                await api.post('/api/panel/restart');
                                showToast($t('panel_settings.restarting'), 'info');
                                
                                await waitForPanel(portChanged ? newPort : null);
                                if (portChanged) {
                                    const protocol = window.location.protocol;
                                    const hostname = window.location.hostname;
                                    window.location.href = `${protocol}//${hostname}:${newPort}`;
                                } else {
                                    window.location.reload();
                                }
                            } catch (e) {
                                showToast($t('common.error'), 'danger');
                            }
                        }
                    });
                }
            } catch (e) {
                showToast($t('panel_settings.validation_error') + ': ' + (e.response?.data?.error || e.message), 'danger');
            } finally {
                saving.value = false;
            }
        };

        const testAI = async () => {
            if (!config.aiEndpoint || !config.aiModel) {
                showToast($t('panel_settings.validation_error'), 'warning');
                return;
            }
            testingAI.value = true;
            try {
                await api.post('/api/panel/ai/test', {
                    aiEndpoint: config.aiEndpoint,
                    aiKey: config.aiKey,
                    aiModel: config.aiModel
                });
                showToast($t('panel_settings.ai_test_success'), 'success');
            } catch (e) {
                showToast($t('panel_settings.ai_test_fail') + ': ' + (e.response?.data?.error || e.message), 'danger');
            } finally {
                testingAI.value = false;
            }
        };

        const reset2FA = () => {
            openModal({
                title: $t('panel_settings.reset_2fa'),
                message: $t('panel_settings.reset_2fa_confirm'),
                callback: async () => {
                    try {
                        const res = await api.get('/api/panel/2fa/generate');
                        const { secret, qr } = res.data;
                        const verifyFlow = () => {
                            setTimeout(() => {
                                openModal({
                                    title: $t('panel_settings.reset_2fa_setup'),
                                    message: `
                                        <div class="text-center">
                                            <p>${$t('panel_settings.reset_2fa_instruction')}</p>
                                            <img src="${qr}" class="img-fluid mb-2" style="max-width: 250px;">
                                            <p class="text-muted small user-select-all">${secret}</p>
                                        </div>
                                    `,
                                    mode: 'input',
                                    placeholder: '6-digit Code',
                                    callback: async (code) => {
                                        if (!code) return;
                                        try {
                                            await api.post('/api/panel/2fa/verify', { secret, token: code });
                                            showToast($t('panel_settings.reset_2fa_success'), 'success');
                                            loadConfig();
                                        } catch (e) {
                                            showToast($t('common.error') + ': ' + (e.response?.data?.error || 'Invalid Code'), 'danger');
                                            verifyFlow();
                                        }
                                    }
                                });
                            }, 300);
                        };
                        verifyFlow();
                    } catch (e) {
                        showToast($t('common.error') + ': ' + (e.response?.data?.error || e.message), 'danger');
                    }
                }
            });
        };

        const updateAccount = async () => {
            if (!accountForm.username) {
                showToast($t('login.placeholder_user'), 'warning');
                return;
            }
            if (!accountForm.currentPassword) {
                showToast($t('panel_settings.current_pass'), 'warning');
                return;
            }
            if (accountForm.newPassword && accountForm.newPassword.length < 6) {
                showToast($t('login.placeholder_pass') + ' (>= 6 chars)', 'warning');
                return;
            }
            if (accountForm.newPassword !== accountForm.confirmNewPassword) {
                showToast($t('login.mismatch_pass'), 'warning');
                return;
            }

            updatingAccount.value = true;
            try {
                const res = await api.post('/api/panel/account/update', {
                    username: accountForm.username,
                    currentPassword: accountForm.currentPassword,
                    newPassword: accountForm.newPassword
                });
                if (res.data.success) {
                    showToast($t('panel_settings.account_update_success'), 'success');
                    accountForm.currentPassword = '';
                    accountForm.newPassword = '';
                    accountForm.confirmNewPassword = '';
                }
            } catch (err) {
                showToast($t('panel_settings.account_update_fail') + ': ' + (err.response?.data?.error || err.message), 'danger');
            } finally {
                updatingAccount.value = false;
            }
        };

        const disable2FA = () => {
            openModal({
                title: $t('panel_settings.disable_2fa'),
                message: $t('panel_settings.disable_2fa_confirm'),
                callback: async () => {
                    try {
                        const res = await api.post('/api/panel/2fa/disable');
                        if (res.data.success) {
                            showToast($t('common.success'), 'success');
                            loadConfig();
                        }
                    } catch (e) {
                        showToast($t('common.error') + ': ' + (e.response?.data?.error || e.message), 'danger');
                    }
                }
            });
        };

        const users = ref([]);
        const isEditingUser = ref(false);
        const savingUser = ref(false);
        const userForm = reactive({
            username: '',
            password: '',
            permissions: [],
            enable2FA: false,
            tempSecret: '',
            tempQR: ''
        });

        const permissionKeys = {
            'instance.control': 'panel_settings.ps_perm_instance_control',
            'instance.properties': 'panel_settings.ps_perm_instance_properties',
            'instance.files': 'panel_settings.ps_perm_instance_files',
            'instance.mods': 'panel_settings.ps_perm_instance_mods',
            'instance.players': 'panel_settings.ps_perm_instance_players',
            'instance.backups': 'panel_settings.ps_perm_instance_backups',
            'panel.settings': 'panel_settings.ps_perm_panel_settings',
            'panel.plugins': 'panel_settings.ps_perm_panel_plugins'
        };
        const permissionOptions = computed(() => {
            const options = {};
            for (const [perm, key] of Object.entries(permissionKeys)) options[perm] = $t(key);
            return options;
        });

        const translatePermission = (perm) => {
            const key = permissionKeys[perm];
            return key ? $t(key).split(' (')[0] : perm;
        };

        const loadUsers = async () => {
            if (store.auth.isSubAccount) return;
            try {
                const res = await api.get('/api/users');
                users.value = res.data.users || [];
            } catch (err) {
                console.error('Failed to load sub-accounts:', err);
            }
        };

        const handle2FAToggle = async () => {
            if (userForm.enable2FA && !userForm.tempSecret) {
                try {
                    const res = await api.get('/api/users/qr', {
                        params: { username: userForm.username || 'SubAccount' }
                    });
                    userForm.tempSecret = res.data.secret;
                    userForm.tempQR = res.data.qr;
                } catch (err) {
                    showToast('生成 2FA 二维码失败', 'danger');
                    userForm.enable2FA = false;
                }
            }
        };

        const openCreateUserModal = async () => {
            isEditingUser.value = false;
            userForm.username = '';
            userForm.password = '';
            userForm.permissions = [];
            userForm.enable2FA = false;
            userForm.tempSecret = '';
            userForm.tempQR = '';
            
            const modalEl = document.getElementById('userModal');
            if (modalEl) {
                const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
                modal.show();
            }
        };

        const openEditUserModal = async (user) => {
            isEditingUser.value = true;
            userForm.username = user.username;
            userForm.password = '';
            userForm.permissions = [...user.permissions];
            userForm.enable2FA = user.has2FA;
            userForm.tempSecret = '';
            userForm.tempQR = '';

            const modalEl = document.getElementById('userModal');
            if (modalEl) {
                const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
                modal.show();
            }
        };

        const saveUser = async () => {
            const username = userForm.username ? userForm.username.trim() : '';
            const password = userForm.password ? userForm.password : '';

            if (!username) {
                showToast('用户名不能为空', 'danger');
                return;
            }
            if (username.length < 2) {
                showToast('用户名长度不能少于 2 位', 'danger');
                return;
            }
            if (!isEditingUser.value) {
                if (!password) {
                    showToast('密码不能为空', 'danger');
                    return;
                }
                if (password.length < 6) {
                    showToast('密码长度不能少于 6 位', 'danger');
                    return;
                }
            } else {
                if (password && password.length < 6) {
                    showToast('密码长度不能少于 6 位', 'danger');
                    return;
                }
            }

            savingUser.value = true;
            try {
                const payload = {
                    username: username,
                    password: password || undefined,
                    permissions: userForm.permissions,
                    enable2FA: userForm.enable2FA,
                    tempSecret: userForm.tempSecret || undefined
                };

                if (isEditingUser.value) {
                    await api.put(`/api/users/${username}`, payload);
                    showToast('修改子账号成功', 'success');
                } else {
                    await api.post('/api/users', payload);
                    showToast('创建子账号成功', 'success');
                }

                const modalEl = document.getElementById('userModal');
                if (modalEl) {
                    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
                    modal.hide();
                }

                await loadUsers();
            } catch (err) {
                showToast(err.response?.data?.error || err.message || '保存失败', 'danger');
            } finally {
                savingUser.value = false;
            }
        };

        const deleteUser = (username) => {
            openModal({
                title: '删除子账号',
                message: `确定删除子账号 "${username}" 吗？此操作无法撤销。`,
                callback: async () => {
                    try {
                        await api.delete(`/api/users/${username}`);
                        showToast('删除子账号成功', 'success');
                        await loadUsers();
                    } catch (err) {
                        showToast(err.response?.data?.error || err.message || '删除失败', 'danger');
                    }
                }
            });
        };

        onMounted(() => {
            loadConfigWithSave();
            loadJars();

            loadInstances();
            loadJavaList();
            loadAppearance();
            loadUsers();
            loadRemoteDebug();
        });

        const savedAppearance = reactive({
            sidebarOpacity: 1,
            contentOpacity: 1,
            cardOpacity: 1,
            loginOpacity: 1,
            instanceOpacity: 1
        });

        const applyAppearanceLive = () => {
            const root = document.documentElement;
            root.style.setProperty('--app-sidebar-opacity', appearance.sidebarOpacity);
            root.style.setProperty('--app-content-opacity', appearance.contentOpacity);
            root.style.setProperty('--app-card-opacity', appearance.cardOpacity);
            root.style.setProperty('--app-login-opacity', appearance.loginOpacity);
            root.style.setProperty('--app-instance-opacity', appearance.instanceOpacity);
        };

        const restoreAppearance = () => {
            const root = document.documentElement;
            root.style.setProperty('--app-sidebar-opacity', savedAppearance.sidebarOpacity);
            root.style.setProperty('--app-content-opacity', savedAppearance.contentOpacity);
            root.style.setProperty('--app-card-opacity', savedAppearance.cardOpacity);
            root.style.setProperty('--app-login-opacity', savedAppearance.loginOpacity);
            root.style.setProperty('--app-instance-opacity', savedAppearance.instanceOpacity);
        };

        const stopWatch = watch(
            () => [appearance.sidebarOpacity, appearance.contentOpacity, appearance.cardOpacity, appearance.loginOpacity, appearance.instanceOpacity],
            () => { applyAppearanceLive(); }
        );

        const originalLoadConfig = loadConfig;
        const loadConfigWithSave = async () => {
            await originalLoadConfig();
            Object.assign(savedAppearance, {
                sidebarOpacity: appearance.sidebarOpacity,
                contentOpacity: appearance.contentOpacity,
                cardOpacity: appearance.cardOpacity,
                loginOpacity: appearance.loginOpacity,
                instanceOpacity: appearance.instanceOpacity
            });
        };

        onUnmounted(() => {
            stopWatch();
            restoreAppearance();
        });

        return {
            store, loading, saving, testingAI, config, lanIps, javaArgsText, webhookText, jars,
            saveConfig, testAI, reset2FA, disable2FA,
            updatingAccount, accountForm, updateAccount, showPass,
            appearance, activeAppearanceTab, appearanceTabs,
            logoInput, bgInput, triggerLogoUpload, triggerBgUpload,
            handleLogoUpload, handleBgUpload, removeLogo, removeBackground,
            activeSettingsTab, settingsTabs, contentRef, showHeaderSave, switchSettingsTab, githubProxyPresets,
            remoteDebug, remoteDebugBaseUrl, loadRemoteDebug, saveRemoteDebugEnabled, regenerateRemoteDebugToken, copyRemoteDebugToken, formatRemoteDebugTime,
            users, isEditingUser, savingUser, userForm, permissionOptions, translatePermission,
            handle2FAToggle, openCreateUserModal, openEditUserModal, saveUser, deleteUser
        };
    }
};
