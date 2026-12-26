import { ref, reactive, onMounted, computed, getCurrentInstance, watch, nextTick } from '/js/vue.esm-browser.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { showToast, openModal } from '../utils.js';

export default {
    template: `
    <div class="animate-fade">
        <div class="page-header d-flex justify-content-between align-items-center mb-4 flex-wrap gap-2">
            <div class="d-flex align-items-center flex-shrink-0">
                <button @click="store.view = store.prevView || 'instance-manager'" class="btn-back me-2 me-md-3">
                    <i class="fa-solid fa-chevron-left"></i>
                </button>
                <div>
                    <h3 class="m-0 fw-bold d-flex align-items-center fs-5 fs-md-3 text-nowrap">
                        <i class="fa-solid fa-puzzle-piece me-2 me-md-3 text-primary"></i>
                        <span>{{ $t('plugins.title') }}</span>
                    </h3>
                    <p class="text-muted mb-0 mt-1 small d-none d-md-block">{{ $t('plugins.description') }}</p>
                </div>
            </div>
            <div class="d-flex gap-1.5 gap-md-2 align-items-center ms-auto">
                <a href="https://4ystudio.github.io/4YPanel/market.html" target="_blank" class="btn btn-outline-info rounded-pill px-2.5 px-md-4 py-1.5 py-md-2" :title="$t('plugins.market_button')">
                    <i class="fa-solid fa-store"></i><span class="d-none d-md-inline ms-1">{{ $t('plugins.market_button') }}</span>
                </a>
                <a href="https://4ystudio.github.io/4YPanel/" target="_blank" class="btn btn-outline-primary rounded-pill px-2.5 px-md-4 py-1.5 py-md-2" :title="$t('plugins.guide_button')">
                    <i class="fa-solid fa-book"></i><span class="d-none d-md-inline ms-1">{{ $t('plugins.guide_button') }}</span>
                </a>
                <button class="btn btn-primary rounded-pill px-2.5 px-md-4 py-1.5 py-md-2 fw-bold shadow-sm" @click="openInstallModal" :title="$t('plugins.install')">
                    <i class="fa-solid fa-plus-circle"></i><span class="d-none d-md-inline ms-1">{{ $t('plugins.install') }}</span>
                </button>
            </div>
        </div>

        <div class="plugin-list-view mt-3">
            <div v-if="loading" class="text-center py-5">
                <div class="spinner-border text-primary" role="status"></div>
                <div class="text-muted mt-2 small">{{ $t('common.loading') }}</div>
            </div>
            <div v-else>
                    <div v-if="plugins.length > 0" class="row g-3">
                    <template v-for="(plugin, idx) in plugins" :key="plugin.id">
                        <div v-if="plugin" class="col-md-6 col-lg-4 stagger-item" :style="{'animation-delay': (idx * 0.05) + 's'}">
                            <div class="card h-100 plugin-card border-secondary shadow-sm" style="border-radius: 16px; transition: all 0.3s ease; background-color: var(--c-surface) !important;">
                                <div class="card-body p-3 p-md-4 d-flex flex-column h-100">
                                    <div class="d-flex align-items-start justify-content-between mb-3">
                                        <div class="d-flex align-items-center gap-3">
                                            <div class="rounded-3 d-flex align-items-center justify-content-center flex-shrink-0"
                                                 :style="{background: plugin.color + '18', color: plugin.color, width: '44px', height: '44px', borderRadius: '12px'}">
                                                <i class="fa-solid" :class="plugin.icon" style="font-size: 1.1rem;"></i>
                                            </div>
                                            <div>
                                                <div class="fw-bold text-truncate" style="max-width: 140px;">{{ plugin.name }}</div>
                                                <div class="text-muted" style="font-size: 0.72rem;">v{{ plugin.version }} · {{ plugin.author }}</div>
                                            </div>
                                        </div>
                                    </div>
                                    <p class="text-muted small mb-3" style="line-height: 1.5; height: 3em; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;">{{ plugin.description }}</p>

                                    <div v-if="plugin.permissions && plugin.permissions.length > 0" class="mb-3 d-flex flex-wrap gap-1">
                                        <span v-for="perm in plugin.permissions.slice(0, 4)" :key="perm"
                                              class="badge rounded-pill px-2 py-1" style="font-size: 0.62rem; background: var(--c-surface-elevated, #f0f0f0); color: var(--c-text-secondary, #666); border: 1px solid var(--c-border, #ddd);">
                                            {{ perm }}
                                        </span>
                                        <span v-if="plugin.permissions.length > 4"
                                              class="badge rounded-pill px-2 py-1" style="font-size: 0.62rem; background: var(--c-surface-elevated, #f0f0f0); color: var(--c-text-secondary, #666); border: 1px solid var(--c-border, #ddd);">
                                            +{{ plugin.permissions.length - 4 }}
                                        </span>
                                    </div>

                                    <div v-if="pluginStatusMap[plugin.id]" class="mb-2 d-flex align-items-center gap-2 small">
                                        <i class="fa-solid fa-heart-pulse" :class="getStatusColor(pluginStatusMap[plugin.id])" style="font-size: 0.7rem;"></i>
                                        <span class="text-muted" style="font-size: 0.7rem;">{{ pluginStatusMap[plugin.id].status || 'ok' }}</span>
                                    </div>

                                    <div v-if="plugin.error" class="mb-2 p-2 rounded-3" style="background: rgba(220,53,69,0.08); border: 1px solid rgba(220,53,69,0.2);">
                                        <div class="d-flex align-items-start gap-2">
                                            <i class="fa-solid fa-circle-exclamation text-danger flex-shrink-0 mt-1" style="font-size: 0.7rem;"></i>
                                            <div class="small text-danger" style="font-size: 0.7rem; line-height: 1.4; word-break: break-all;">{{ plugin.error }}</div>
                                        </div>
                                    </div>

                                    <!-- Hover Swap Container -->
                                    <div class="card-hover-swap-container position-relative mt-auto pt-2" style="height: 38px;">
                                        <!-- Info Panel (visible when NOT hovered) -->
                                        <div class="card-info-view w-100 h-100 d-flex align-items-center justify-content-between">
                                            <div class="d-flex align-items-center gap-2">
                                                <span class="status-indicator" :class="plugin.error ? 'bg-danger' : (plugin.enabled && plugin.loaded ? 'bg-success' : 'bg-secondary')" style="width: 6px; height: 6px;"></span>
                                                <span class="small" :class="plugin.error ? 'text-danger' : (plugin.enabled && plugin.loaded ? 'text-success' : 'text-muted')">
                                                    {{ plugin.error ? $t('plugins.error') : (plugin.enabled && plugin.loaded ? $t('plugins.running') : $t('plugins.stopped')) }}
                                                </span>
                                            </div>
                                            <div class="small text-muted font-monospace" style="font-size: 0.65rem;">
                                                {{ plugin.homepage ? $t('plugins.linked_homepage') : $t('plugins.local_plugin') }}
                                            </div>
                                        </div>
                                        <!-- Buttons Panel (visible when hovered) -->
                                        <div class="card-action-view w-100 h-100 d-flex align-items-center justify-content-end">
                                            <div class="d-flex gap-2 align-items-center">
                                                <button v-if="plugin.updateUrl" class="btn btn-sm btn-outline-warning px-2 py-0" @click="checkPluginUpdate(plugin)" :disabled="checkingUpdate === plugin.id" style="font-size: 0.72rem; border-radius: 8px;" :title="$t('plugins.check_update_tip')">
                                                    <i class="fa-solid" :class="checkingUpdate === plugin.id ? 'fa-spinner fa-spin' : 'fa-arrows-rotate'"></i>
                                                </button>
                                                <button v-if="pluginSettingsMap[plugin.id]" class="btn btn-sm btn-outline-info px-2 py-0" @click="openSettingsModal(plugin)" style="font-size: 0.72rem; border-radius: 8px;" :title="$t('plugins.settings') || 'Settings'">
                                                    <i class="fa-solid fa-gear"></i>
                                                </button>
                                                <div class="form-check form-switch m-0 me-1">
                                                    <input class="form-check-input" type="checkbox" :checked="plugin.enabled"
                                                        @change="togglePlugin(plugin)" :disabled="toggling === plugin.id">
                                                </div>
                                                <button class="btn btn-sm btn-outline-secondary px-2 py-0" @click="exportPlugin(plugin)" style="font-size: 0.72rem; border-radius: 8px;" :title="$t('common.export')">
                                                    <i class="fa-solid fa-download"></i>
                                                </button>
                                                <button class="btn btn-sm btn-outline-danger px-2 py-0" @click="askUninstall(plugin)" style="font-size: 0.72rem; border-radius: 8px;" :title="$t('common.delete')">
                                                    <i class="fa-solid fa-trash"></i>
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </template>
                </div>
                <div v-else class="text-center py-5">
                    <i class="fa-solid fa-puzzle-piece d-block mb-3 opacity-25" style="font-size: 3rem;"></i>
                    <p class="text-muted mb-0">{{ $t('plugins.no_plugins') }}</p>
                    <p class="text-muted small">{{ $t('plugins.no_plugins_hint') }}</p>
                </div>
            </div>
        </div>

        <Teleport to="body">
            <Transition name="modal-fade">
                <div class="modal fade show" v-if="showInstallModal" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="closeInstallModal" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
                        <div class="modal-content border-0 shadow-lg overflow-hidden" style="border-radius: 20px; background-color: var(--c-surface); color: var(--c-text-primary);">
                            <div class="modal-header border-0 pb-0 pt-4 px-4">
                                <h5 class="modal-title fw-bold">
                                    <i class="fa-solid me-2 text-primary" :class="showUninstallConfirm ? 'fa-trash-can' : (updatingPlugin || analysisResult?.isUpdate ? 'fa-arrows-rotate' : 'fa-plus-circle')"></i>
                                    <span v-if="showUninstallConfirm">
                                        {{ $t('plugins.uninstall_title') }}
                                    </span>
                                    <span v-else-if="analysisResult">
                                        {{ analysisResult.isUpdate ? $t('plugins.update_title', {name: localize(analysisResult.manifest?.name)}) : $t('plugins.install_confirm_title') }}
                                    </span>
                                    <span v-else>
                                        {{ updatingPlugin ? $t('plugins.update_title', {name: updatingPlugin?.name}) : $t('plugins.install_title') }}
                                    </span>
                                </h5>
                                <button type="button" class="btn-close" @click="closeInstallModal"></button>
                            </div>
                            <div class="modal-body p-3 p-md-4">
                                <div v-if="showUninstallConfirm" class="text-center py-2">
                                    <div class="rounded-circle bg-danger-subtle text-danger mx-auto d-flex align-items-center justify-content-center mb-4" style="width: 80px; height: 80px;">
                                        <i class="fa-solid fa-trash-can" style="font-size: 2.2rem;"></i>
                                    </div>
                                    <h5 class="fw-bold mb-3">{{ $t('plugins.uninstall_confirm', {name: pluginToUninstall?.name}) }}</h5>
                                    <p class="text-muted small mb-4 px-4">{{ $t('plugins.uninstall_warning_hint') }}</p>
                                    
                                    <div class="text-start mb-0">
                                        <label class="form-label small fw-bold text-muted">{{ $t('plugins.type_to_confirm_hint', {name: pluginToUninstall?.name}) }}</label>
                                        <input type="text" class="form-control text-center fw-bold" v-model="uninstallConfirmName" :placeholder="pluginToUninstall?.name" @keyup.enter="confirmUninstall">
                                    </div>
                                </div>
                                <div v-else-if="!disclaimerAccepted" class="text-center py-3">
                                    <div class="rounded-3 d-inline-flex align-items-center justify-content-center bg-warning-subtle text-warning mb-3" style="width: 64px; height: 64px; border-radius: 16px !important;">
                                        <i class="fa-solid fa-shield-halved" style="font-size: 1.5rem;"></i>
                                    </div>
                                    <h6 class="fw-bold mb-3">{{ $t('plugins.disclaimer_title') }}</h6>
                                    <div class="text-start p-3 disclaimer-box rounded-3 mb-3 small" style="line-height: 1.6; max-height: 200px; overflow-y: auto;">
                                        <p class="mb-2">{{ $t('plugins.disclaimer_line1') }}</p>
                                        <p class="mb-2">{{ $t('plugins.disclaimer_line2') }}</p>
                                        <p class="mb-0">{{ $t('plugins.disclaimer_line3') }}</p>
                                    </div>
                                    <div class="form-check d-inline-block text-start mb-0">
                                        <input type="checkbox" class="form-check-input" id="disclaimerCheck" v-model="disclaimerChecked">
                                        <label class="form-check-label small fw-medium" for="disclaimerCheck">{{ $t('plugins.disclaimer_confirm') }}</label>
                                    </div>
                                </div>
                                <div v-else-if="analysisResult">
                                    <div class="plugin-preview-card p-3 p-md-4 rounded-4 mb-3" :class="analysisResult.isUpdate ? 'bg-info-subtle border-info-subtle' : 'bg-primary-subtle border-primary-subtle'" style="border: 1px solid;">
                                        <div class="d-flex align-items-start gap-2.5 gap-md-3">
                                            <div class="rounded-3 p-2 p-md-3 shadow-sm d-flex align-items-center justify-content-center flex-shrink-0 bg-body border border-secondary border-opacity-10" style="width: 48px; height: 48px;">
                                                <i class="fa-solid fa-puzzle-piece text-primary fs-3"></i>
                                            </div>
                                            <div class="flex-grow-1" style="min-width: 0;">
                                                <div class="d-flex align-items-center flex-wrap gap-2 mb-1">
                                                    <h5 class="fw-bold mb-0 text-break">{{ localize(analysisResult.manifest?.name) }}</h5>
                                                    <span class="badge rounded-pill flex-shrink-0" :class="analysisResult.isUpdate ? 'bg-info' : 'bg-primary'">
                                                        {{ analysisResult.isUpdate ? $t('plugins.update_badge') : $t('plugins.new_badge') }}
                                                    </span>
                                                </div>
                                                <p class="text-muted small mb-2 text-break">{{ localize(analysisResult.manifest?.description) }}</p>
                                                <div class="d-flex flex-wrap gap-2 gap-md-3 small">
                                                    <span><i class="fa-solid fa-code-branch me-1 text-muted"></i>{{ analysisResult.manifest?.version }}</span>
                                                    <span><i class="fa-solid fa-user me-1 text-muted"></i>{{ analysisResult.manifest?.author }}</span>
                                                </div>
                                            </div>
                                        </div>
                                        <div v-if="analysisResult.manifest?.permissions && analysisResult.manifest.permissions.length > 0" class="mt-3 p-3 bg-warning bg-opacity-10 rounded-3 border border-warning border-opacity-25">
                                            <h6 class="fw-bold small mb-2 text-warning"><i class="fa-solid fa-shield-halved me-1"></i>{{ $t('plugins.permissions_title') || '权限声明' }}</h6>
                                            <div class="d-flex flex-wrap gap-1">
                                                <span v-for="perm in analysisResult.manifest.permissions" :key="perm"
                                                      class="badge bg-warning bg-opacity-10 text-warning border border-warning border-opacity-25 rounded-pill px-2 py-1" style="font-size: 0.68rem;">
                                                    {{ getPermissionLabel(perm) }}
                                                </span>
                                            </div>
                                        </div>
                                        <div v-if="analysisResult.manifest?.dependencies" class="mt-3 p-3 bg-warning bg-opacity-10 rounded-4 border border-warning border-opacity-25">
                                            <h6 class="fw-bold small mb-2 text-warning"><i class="fa-solid fa-box-open me-1"></i>{{ $t('plugins.dependency_found') }}</h6>
                                            <div class="d-flex flex-wrap gap-2 mb-2">
                                                <span v-for="(ver, name) in analysisResult.manifest.dependencies" :key="name" class="badge bg-warning bg-opacity-10 text-warning border border-warning border-opacity-25 rounded-pill px-3 py-2" style="font-size: 0.7rem;">
                                                    <i class="fa-brands fa-npm me-1"></i>{{ name }}@{{ ver }}
                                                </span>
                                            </div>
                                            <p class="text-muted m-0" style="font-size: 0.7rem; line-height: 1.4;">{{ $t('plugins.dependency_npm_notice') }}</p>
                                        </div>
                                        <div v-if="analysisResult.manifest?.pluginDependencies && Object.keys(analysisResult.manifest.pluginDependencies).length > 0" class="mt-3 p-3 bg-info bg-opacity-10 rounded-3 border border-info border-opacity-25">
                                            <h6 class="fw-bold small mb-2 text-info"><i class="fa-solid fa-puzzle-piece me-1"></i>{{ $t('plugins.plugin_dependencies') || '插件依赖' }}</h6>
                                            <div class="d-flex flex-wrap gap-2">
                                                <span v-for="(ver, depId) in analysisResult.manifest.pluginDependencies" :key="depId" class="badge bg-info bg-opacity-10 text-info border border-info border-opacity-25 rounded-pill px-2 py-1" style="font-size: 0.68rem;">
                                                    {{ depId }}@{{ ver }}
                                                </span>
                                            </div>
                                        </div>
                                        
                                        <div v-if="analysisResult.isUpdate && analysisResult.existing" class="mt-4 p-3 bg-white bg-opacity-50 rounded-3 border border-white">
                                            <h6 class="fw-bold small mb-2"><i class="fa-solid fa-clock-rotate-left me-1"></i>{{ $t('plugins.update_comparison') }}</h6>
                                            <div class="row g-2 text-center">
                                                <div class="col-5">
                                                    <div class="small text-muted">{{ $t('plugins.current_version') }}</div>
                                                    <div class="fw-bold text-danger">{{ analysisResult.existing.version }}</div>
                                                </div>
                                                <div class="col-2 d-flex align-items-center justify-content-center">
                                                    <i class="fa-solid fa-arrow-right text-muted"></i>
                                                </div>
                                                <div class="col-5">
                                                    <div class="small text-muted">{{ $t('plugins.new_version') }}</div>
                                                    <div class="fw-bold text-success">{{ analysisResult.manifest?.version }}</div>
                                                </div>
                                            </div>
                                            <div v-if="analysisResult.manifest?.version && compareVersions(analysisResult.manifest.version, analysisResult.existing.version) < 0" class="mt-2 text-center text-warning small fw-bold">
                                                <i class="fa-solid fa-triangle-exclamation me-1"></i>{{ $t('plugins.downgrade_warning') }}
                                            </div>
                                        </div>
                                    </div>
                                    <div class="alert alert-info border-0 rounded-3 small">
                                        <i class="fa-solid fa-circle-info me-2"></i>{{ $t('plugins.install_confirm_hint') }}
                                    </div>
                                </div>
                                <div v-else>
                                    <div class="mb-4 text-center">
                                        <div class="rounded-circle bg-primary-subtle mx-auto d-flex align-items-center justify-content-center mb-3" style="width: 64px; height: 64px;">
                                            <i class="fa-solid fa-cloud-arrow-up text-primary" style="font-size: 1.5rem;"></i>
                                        </div>
                                        <p class="text-muted small px-3">{{ $t('plugins.upload_desc') }}</p>
                                    </div>

                                    <div class="mb-3">
                                        <label class="form-label small fw-bold text-muted">{{ $t('plugins.install_file_label') }}</label>
                                        <div class="input-group">
                                            <input type="file" class="form-control border-end-0" ref="installFileInput" accept=".zip" @change="handleFileChange" style="border-radius: 12px 0 0 12px;">
                                            <span class="input-group-text bg-white border-start-0" style="border-radius: 0 12px 12px 0;"><i class="fa-solid fa-file-zipper text-muted"></i></span>
                                        </div>
                                        <div class="form-text small text-muted mt-2">{{ $t('plugins.install_file_hint') }}</div>
                                    </div>
                                </div>
                            </div>
                            <div class="modal-footer border-0 pt-0 px-4 pb-4">
                                <button class="btn rounded-pill px-4" @click="closeInstallModal" :disabled="installing" :class="store.isDark ? 'btn-outline-light' : 'btn-light'">{{ $t('common.cancel') }}</button>
                                
                                <button v-if="showUninstallConfirm" class="btn btn-danger rounded-pill px-4 fw-bold" @click="confirmUninstall" :disabled="installing || uninstallConfirmName !== pluginToUninstall?.name">
                                    <span v-if="installing" class="spinner-border spinner-border-sm me-1"></span>
                                    <i v-else class="fa-solid fa-trash-can me-1"></i>{{ $t('common.delete') }}
                                </button>

                                <button v-else-if="!disclaimerAccepted" class="btn btn-warning rounded-pill px-4 fw-bold" @click="disclaimerAccepted = disclaimerChecked" :disabled="!disclaimerChecked">
                                    <i class="fa-solid fa-check me-1"></i>{{ $t('plugins.disclaimer_agree') }}
                                </button>
                                
                                <button v-else-if="analysisResult" class="btn btn-primary rounded-pill px-4 fw-bold" @click="confirmInstall" :disabled="installing">
                                    <span v-if="installing" class="spinner-border spinner-border-sm me-1"></span>
                                    <i v-else class="fa-solid fa-check-circle me-1"></i>
                                    {{ analysisResult.isUpdate ? $t('plugins.confirm_update') : $t('plugins.confirm_install') }}
                                </button>

                                <button v-else class="btn btn-primary rounded-pill px-4 fw-bold" @click="startUpload" :disabled="installing || !hasFile">
                                    <span v-if="installing" class="spinner-border spinner-border-sm me-1"></span>
                                    <i v-else class="fa-solid fa-cloud-arrow-up me-1"></i>{{ $t('plugins.upload_analyze') }}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

        <Teleport to="body">
            <Transition name="modal-fade">
                <div class="modal fade show" v-if="showSettingsModal" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="closeSettingsModal" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
                        <div class="modal-content border-0 shadow-lg overflow-hidden" style="border-radius: 20px; background-color: var(--c-surface); color: var(--c-text-primary);">
                            <div class="modal-header border-0 pb-0 pt-4 px-4">
                                <h5 class="modal-title fw-bold">
                                    <i class="fa-solid fa-gear me-2 text-info"></i>
                                    {{ settingsPlugin?.name }} - {{ $t('plugins.settings') || '设置' }}
                                </h5>
                                <button type="button" class="btn-close" @click="closeSettingsModal"></button>
                            </div>
                            <div class="modal-body px-4 py-4">
                                <div v-if="settingsSchema && settingsSchema.fields">
                                    <div v-for="field in settingsSchema.fields" :key="field.key" class="mb-3">
                                        <label class="form-label small fw-bold">
                                            {{ localize(field.label) }}
                                            <span v-if="field.required" class="text-danger">*</span>
                                        </label>
                                        <p v-if="field.description" class="text-muted mb-1" style="font-size: 0.72rem;">{{ localize(field.description) }}</p>

                                        <select v-if="field.type === 'select'" class="form-select" v-model="settingsForm[field.key]">
                                            <option v-for="opt in field.options" :key="opt.value" :value="opt.value">{{ localize(opt.label) }}</option>
                                        </select>
                                        <div v-else-if="field.type === 'boolean'" class="form-check form-switch">
                                            <input class="form-check-input" type="checkbox" v-model="settingsForm[field.key]" :id="'setting-' + field.key">
                                            <label class="form-check-label small" :for="'setting-' + field.key">{{ localize(field.label) }}</label>
                                        </div>
                                        <textarea v-else-if="field.type === 'textarea'" class="form-control" v-model="settingsForm[field.key]" :rows="field.rows || 3" :placeholder="localize(field.placeholder)"></textarea>
                                        <input v-else-if="field.type === 'number'" type="number" class="form-control" v-model.number="settingsForm[field.key]" :min="field.min" :max="field.max" :step="field.step || 1">
                                        <input v-else-if="field.type === 'secret' || field.type === 'password'" type="password" class="form-control" v-model="settingsForm[field.key]" :placeholder="localize(field.placeholder)" autocomplete="new-password">
                                        <input v-else type="text" class="form-control" v-model="settingsForm[field.key]" :placeholder="localize(field.placeholder)">
                                    </div>
                                </div>
                                <div v-else class="text-center py-4 text-muted">
                                    <i class="fa-solid fa-gear d-block mb-2 opacity-25" style="font-size: 2rem;"></i>
                                    <p>{{ $t('plugins.no_settings') || '该插件未注册设置项' }}</p>
                                </div>
                            </div>
                            <div class="modal-footer border-0 pt-0 px-4 pb-4">
                                <button class="btn rounded-pill px-4" @click="closeSettingsModal" :class="store.isDark ? 'btn-outline-light' : 'btn-light'">{{ $t('common.cancel') }}</button>
                                <button v-if="settingsSchema && settingsSchema.fields" class="btn btn-outline-warning rounded-pill px-4" @click="resetSettings">
                                    <i class="fa-solid fa-rotate-left me-1"></i>{{ $t('common.reset') || '重置' }}
                                </button>
                                <button v-if="settingsSchema && settingsSchema.fields" class="btn btn-primary rounded-pill px-4 fw-bold" @click="saveSettings" :disabled="savingSettings">
                                    <span v-if="savingSettings" class="spinner-border spinner-border-sm me-1"></span>
                                    <i v-else class="fa-solid fa-check me-1"></i>{{ $t('common.save') || '保存' }}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

        <Teleport to="body">
            <Transition name="modal-fade">
                <div class="modal fade show" v-if="showUpdateModal" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="showUpdateModal = false" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered">
                        <div class="modal-content border-0 shadow-lg" style="border-radius: 20px; background-color: var(--c-surface); color: var(--c-text-primary);">
                            <div class="modal-header border-0 pb-0 pt-4 px-4">
                                <h5 class="modal-title fw-bold">
                                    <i class="fa-solid fa-arrows-rotate me-2 text-warning"></i>
                                    {{ $t('plugins.update_modal_title', { name: updateInfo?.name }) }}
                                </h5>
                                <button type="button" class="btn-close" @click="showUpdateModal = false"></button>
                            </div>
                            <div class="modal-body px-4 py-3">
                                <div class="p-3 bg-light bg-opacity-50 rounded-3 border mb-3 text-dark">
                                    <div class="row text-center">
                                        <div class="col-5">
                                            <div class="small text-muted">{{ $t('plugins.current_version') }}</div>
                                            <div class="fw-bold text-danger">{{ updateInfo?.currentVersion }}</div>
                                        </div>
                                        <div class="col-2 d-flex align-items-center justify-content-center">
                                            <i class="fa-solid fa-arrow-right text-muted"></i>
                                        </div>
                                        <div class="col-5">
                                            <div class="small text-muted">{{ $t('plugins.new_version') }}</div>
                                            <div class="fw-bold text-success">{{ updateInfo?.latestVersion }}</div>
                                        </div>
                                    </div>
                                </div>
                                <div v-if="updateInfo?.changelog" class="mb-3">
                                    <label class="form-label small fw-bold text-muted">{{ $t('plugins.update_changelog') }}</label>
                                    <div class="p-3 rounded-3 small bg-light text-dark" style="max-height: 150px; overflow-y: auto; white-space: pre-wrap; line-height: 1.5;">
                                        {{ updateInfo?.changelog }}
                                    </div>
                                </div>
                                <p class="text-muted small mb-0">{{ $t('plugins.update_note') }}</p>
                            </div>
                            <div class="modal-footer border-0 pt-0 px-4 pb-4">
                                <button class="btn rounded-pill px-4" @click="showUpdateModal = false" :disabled="updatingPluginRemote" :class="store.isDark ? 'btn-outline-light' : 'btn-light'">{{ $t('common.cancel') }}</button>
                                <button class="btn btn-primary rounded-pill px-4 fw-bold" @click="triggerRemoteUpdate" :disabled="updatingPluginRemote">
                                    <span v-if="updatingPluginRemote" class="spinner-border spinner-border-sm me-1"></span>
                                    <i v-else class="fa-solid fa-check me-1"></i>{{ $t('plugins.update_now') }}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>
    </div>
    `,

    setup() {
        const { proxy } = getCurrentInstance();
        const $t = proxy.$t;

        const localize = (field) => {
            if (!field) return '';
            if (typeof field === 'string') return field;
            if (typeof field === 'object') {
                return field[store.lang] || field['en'] || field['zh'] || Object.values(field)[0] || '';
            }
            return String(field);
        };

        const plugins = ref([]);
        const loading = ref(false);
        const toggling = ref(null);
        const showInstallModal = ref(false);
        const disclaimerAccepted = ref(false);
        const disclaimerChecked = ref(false);
        const installPath = ref('');
        const installing = ref(false);
        const installFileInput = ref(null);
        const updatingPlugin = ref(null);
        const analysisResult = ref(null);
        const hasFile = ref(false);
        const showUninstallConfirm = ref(false);
        const pluginToUninstall = ref(null);
        const uninstallConfirmName = ref('');
        const knownPermissions = ref({});
        const pluginStatusMap = ref({});
        const pluginSettingsMap = ref({});
        const showSettingsModal = ref(false);
        const settingsPlugin = ref(null);
        const settingsSchema = ref(null);
        const settingsForm = reactive({});
        const savingSettings = ref(false);

        const refreshPlugins = async () => {
            loading.value = true;
            try {
                const [listRes, permRes, statusRes, settingsRes] = await Promise.allSettled([
                    api.get('/api/plugins/list?lang=' + (store.lang || 'zh')),
                    api.get('/api/plugins/permissions'),
                    api.get('/api/plugins/status'),
                    api.get('/api/plugins/settings')
                ]);
                if (listRes.status === 'fulfilled') plugins.value = listRes.value.data;
                if (permRes.status === 'fulfilled') knownPermissions.value = permRes.value.data;
                if (statusRes.status === 'fulfilled') pluginStatusMap.value = statusRes.value.data;
                if (settingsRes.status === 'fulfilled') {
                    const allSettings = settingsRes.value.data;
                    const map = {};
                    for (const [id, s] of Object.entries(allSettings)) {
                        if (s && s.schema) map[id] = s;
                    }
                    pluginSettingsMap.value = map;
                }
            } catch (e) {
                showToast(e.response?.data?.error || e.message, 'danger');
            } finally {
                loading.value = false;
            }
        };

        const getPermissionLabel = (perm) => {
            const info = knownPermissions.value[perm];
            if (info && info.label) return localize(info.label);
            return perm;
        };

        const getStatusColor = (status) => {
            if (!status) return 'text-muted';
            const s = (status.status || '').toLowerCase();
            if (s === 'ok' || s === 'healthy' || s === 'running') return 'text-success';
            if (s === 'warning' || s === 'degraded') return 'text-warning';
            if (s === 'error' || s === 'critical' || s === 'unhealthy') return 'text-danger';
            return 'text-muted';
        };

        const togglePlugin = async (plugin) => {
            toggling.value = plugin.id;
            try {
                const action = plugin.enabled ? 'disable' : 'enable';
                await api.post(`/api/plugins/${action}`, { pluginId: plugin.id });
                showToast($t(`plugins.${action}d_success`, { name: plugin.name }) + (action === 'enable' ? '' : ' (若未生效请尝试重启面板)'), 'success');
                await refreshPlugins();
                if (window.loadPlugins) await window.loadPlugins();
            } catch (e) {
                const errorMsg = e.response?.data?.error || e.message;
                showToast(`${$t('plugins.error')}: ${errorMsg}`, 'danger');
                await refreshPlugins();
            } finally {
                toggling.value = null;
            }
        };

        const exportPlugin = (plugin) => {
            window.open(`/api/plugins/export/${plugin.id}`, '_blank');
        };

        const openInstallModal = () => {
            updatingPlugin.value = null;
            analysisResult.value = null;
            disclaimerAccepted.value = false;
            disclaimerChecked.value = false;
            showUninstallConfirm.value = false;
            showInstallModal.value = true;
        };

        const openUpdateModal = (plugin) => {
            updatingPlugin.value = plugin;
            analysisResult.value = null;
            disclaimerAccepted.value = true;
            showUninstallConfirm.value = false;
            showInstallModal.value = true;
        };

        const closeInstallModal = () => {
            if (installing.value) return;
            showInstallModal.value = false;
            setTimeout(() => {
                updatingPlugin.value = null;
                analysisResult.value = null;
                hasFile.value = false;
                showUninstallConfirm.value = false;
                pluginToUninstall.value = null;
                uninstallConfirmName.value = '';
            }, 300);
        };

        const handleFileChange = (e) => {
            hasFile.value = !!e.target.files[0];
        };

        const startUpload = async () => {
            const file = installFileInput.value.files[0];
            if (!file) return;

            installing.value = true;
            const formData = new FormData();
            formData.append('plugin', file, 'upload.bin');
            formData.append('fileName', file.name);

            try {
                const res = await api.post('/api/plugins/upload', formData, {
                    headers: { 'Content-Type': 'multipart/form-data' }
                });
                analysisResult.value = res.data.analysis;
                if (analysisResult.value?.isUpdate) {
                    disclaimerAccepted.value = true;
                }
            } catch (e) {
                showToast(e.response?.data?.error || e.message, 'danger');
            } finally {
                installing.value = false;
            }
        };

        const confirmInstall = async () => {
            if (!analysisResult.value) return;
            installing.value = true;
            try {
                await api.post('/api/plugins/install-confirm', { 
                    tempDir: analysisResult.value.tempDir,
                    finalDir: analysisResult.value.finalDir,
                    isUpdate: analysisResult.value.isUpdate
                });
                showToast((analysisResult.value.isUpdate ? $t('plugins.update_success') : $t('plugins.install_success')) + ' (部分功能可能需要重启面板)', 'success');
                showInstallModal.value = false;
                analysisResult.value = null;
                await refreshPlugins();
                if (window.loadPlugins) await window.loadPlugins();
            } catch (e) {
                showToast(e.response?.data?.error || e.message, 'danger');
            } finally {
                installing.value = false;
            }
        };

        const askUninstall = (plugin) => {
            pluginToUninstall.value = plugin;
            showUninstallConfirm.value = true;
            uninstallConfirmName.value = '';
            showInstallModal.value = true;
        };

        const confirmUninstall = async () => {
            if (!pluginToUninstall.value || uninstallConfirmName.value !== pluginToUninstall.value.name) return;
            installing.value = true;
            try {
                await api.post('/api/plugins/uninstall', { pluginId: pluginToUninstall.value.id });
                showToast($t('plugins.uninstalled_success', { name: pluginToUninstall.value.name }), 'success');
                showInstallModal.value = false;
                await refreshPlugins();
                if (window.loadPlugins) await window.loadPlugins();
            } catch (e) {
                showToast(e.response?.data?.error || e.message, 'danger');
            } finally {
                installing.value = false;
            }
        };

        const openSettingsModal = (plugin) => {
            const settingsInfo = pluginSettingsMap.value[plugin.id];
            if (!settingsInfo || !settingsInfo.schema) return;
            settingsPlugin.value = plugin;
            settingsSchema.value = settingsInfo.schema;
            Object.keys(settingsForm).forEach(k => delete settingsForm[k]);
            if (settingsInfo.values) {
                Object.assign(settingsForm, settingsInfo.values);
            }
            if (settingsSchema.value.defaults) {
                for (const [k, v] of Object.entries(settingsSchema.value.defaults)) {
                    if (settingsForm[k] === undefined) settingsForm[k] = v;
                }
            }
            showSettingsModal.value = true;
        };

        const closeSettingsModal = () => {
            showSettingsModal.value = false;
            setTimeout(() => {
                settingsPlugin.value = null;
                settingsSchema.value = null;
                Object.keys(settingsForm).forEach(k => delete settingsForm[k]);
            }, 300);
        };

        const saveSettings = async () => {
            if (!settingsPlugin.value) return;
            savingSettings.value = true;
            try {
                await api.post('/api/plugins/settings', {
                    pluginId: settingsPlugin.value.id,
                    values: { ...settingsForm }
                });
                showToast(($t('plugins.settings_saved') || '设置已保存'), 'success');
                await refreshPlugins();
                closeSettingsModal();
            } catch (e) {
                showToast(e.response?.data?.error || e.message, 'danger');
            } finally {
                savingSettings.value = false;
            }
        };

        const resetSettings = async () => {
            if (!settingsSchema.value || !settingsSchema.value.defaults) return;
            Object.keys(settingsForm).forEach(k => delete settingsForm[k]);
            Object.assign(settingsForm, { ...settingsSchema.value.defaults });
        };

        const compareVersions = (v1, v2) => {
            const parts1 = v1.split('.').map(Number);
            const parts2 = v2.split('.').map(Number);
            for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
                const p1 = parts1[i] || 0;
                const p2 = parts2[i] || 0;
                if (p1 > p2) return 1;
                if (p1 < p2) return -1;
            }
            return 0;
        };

        const checkingUpdate = ref(null);
        const updateInfo = ref(null);
        const showUpdateModal = ref(false);
        const updatingPluginRemote = ref(false);

        const checkPluginUpdate = async (plugin) => {
            checkingUpdate.value = plugin.id;
            try {
                const res = await api.get('/api/plugins/check-update', { params: { pluginId: plugin.id } });
                const data = res.data;
                if (compareVersions(data.latestVersion, data.currentVersion) > 0) {
                    updateInfo.value = {
                        pluginId: plugin.id,
                        name: plugin.name,
                        currentVersion: data.currentVersion,
                        latestVersion: data.latestVersion,
                        downloadUrl: data.downloadUrl,
                        changelog: data.changelog
                    };
                    showUpdateModal.value = true;
                } else {
                    showToast('已是最新版本！', 'success');
                }
            } catch (e) {
                showToast('获取更新失败: ' + (e.response?.data?.error || e.message), 'danger');
            } finally {
                checkingUpdate.value = null;
            }
        };

        const triggerRemoteUpdate = async () => {
            if (!updateInfo.value) return;
            updatingPluginRemote.value = true;
            try {
                await api.post('/api/plugins/update-remote', {
                    pluginId: updateInfo.value.pluginId,
                    downloadUrl: updateInfo.value.downloadUrl
                });
                showToast('插件更新成功！已自动加载新版本。', 'success');
                showUpdateModal.value = false;
                await refreshPlugins();
                if (window.loadPlugins) await window.loadPlugins();
            } catch (e) {
                showToast('更新失败: ' + (e.response?.data?.error || e.message), 'danger');
            } finally {
                updatingPluginRemote.value = false;
            }
        };

        onMounted(() => {
            refreshPlugins();
        });

        return {
            store, plugins, loading, toggling, localize,
            showInstallModal, disclaimerAccepted, disclaimerChecked, installPath, installing, installFileInput,
            refreshPlugins, togglePlugin, exportPlugin, askUninstall, confirmUninstall, startUpload, confirmInstall, openInstallModal, openUpdateModal, closeInstallModal,
            updatingPlugin, analysisResult, hasFile, handleFileChange, compareVersions,
            showUninstallConfirm, pluginToUninstall, uninstallConfirmName,
            knownPermissions, getPermissionLabel, pluginStatusMap, getStatusColor,
            pluginSettingsMap, showSettingsModal, settingsPlugin, settingsSchema, settingsForm,
            openSettingsModal, closeSettingsModal, saveSettings, resetSettings, savingSettings,
            checkingUpdate, updateInfo, showUpdateModal, updatingPluginRemote, checkPluginUpdate, triggerRemoteUpdate
        };
    }
};
