import { ref, reactive, onMounted, onUnmounted, computed, watch, nextTick } from '/js/vue.esm-browser.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { showToast, openModal } from '../utils.js';
import { createI18n } from '../i18n.js';

export default {
    name: 'ScrollManager',
    template: `
    <div class="animate-fade scroll-manager-view">
        <!-- 页面顶部 Header -->
        <div class="page-header d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
            <div class="d-flex align-items-center">
                <div>
                    <h3 class="m-0 fw-bold d-flex align-items-center">
                        <i class="fa-solid fa-scroll me-2 me-md-3 text-primary" style="color: #8b5cf6 !important;"></i>
                        <span>{{ $t('scrolls.title') || '卷轴管理' }}</span>
                        <span v-if="currentInstanceName" class="badge rounded-pill ms-2 text-white shadow-sm" style="background: rgba(139, 92, 246, 0.85); font-size: 0.72rem; font-weight: 500;">
                            <i class="fa-solid fa-cube me-1"></i>{{ currentInstanceName }}
                        </span>
                    </h3>
                    <p class="text-muted mb-0 mt-1 small d-none d-md-block">{{ $t('scrolls.description') || '管理和配置自动化脚本卷轴，通过控制台事件与指令注入实现游戏自动化' }}</p>
                </div>
            </div>
            <div class="d-flex gap-2">
                <button class="btn btn-outline-secondary rounded-pill px-3 px-md-4" @click="openSysSettings" :title="$t('scrolls.sys_settings')">
                    <i class="fa-solid fa-gear"></i><span class="d-none d-md-inline ms-1">{{ $t('scrolls.sys_settings') }}</span>
                </button>
                <a href="https://4ystudio.github.io/4YPanel/scrolls-market.html" target="_blank" class="btn btn-outline-info rounded-pill px-3 px-md-4">
                    <i class="fa-solid fa-store"></i><span class="d-none d-md-inline ms-1">{{ $t('scrolls.market_button') }}</span>
                </a>
                <a href="https://4ystudio.github.io/4YPanel/scrolls-guide/" target="_blank" class="btn btn-outline-primary rounded-pill px-3 px-md-4">
                    <i class="fa-solid fa-book"></i><span class="d-none d-md-inline ms-1">{{ $t('scrolls.guide_button') }}</span>
                </a>
                <button class="btn btn-primary rounded-pill px-3 px-md-4 fw-bold shadow-sm" @click="openInstallModal">
                    <i class="fa-solid fa-plus-circle"></i><span class="d-none d-md-inline ms-1">{{ $t('scrolls.install') }}</span>
                </button>
            </div>
        </div>

        <!-- 卷轴列表视图 -->
        <div class="scroll-list-view mt-3">
            <div v-if="loading" class="text-center py-5">
                <div class="spinner-border text-primary" role="status"></div>
                <div class="text-muted mt-2 small">{{ $t('common.loading') }}</div>
            </div>
            <div v-else>
                <div v-if="scrolls.length > 0" class="row g-3">
                    <template v-for="(scroll, idx) in scrolls" :key="scroll.id">
                        <div v-if="scroll" class="col-md-6 col-lg-4 stagger-item" :style="{'animation-delay': (idx * 0.05) + 's'}">
                            <div class="card h-100 plugin-card border-secondary shadow-sm" style="border-radius: 16px; transition: all 0.3s ease; background-color: var(--c-surface) !important;">
                                <div class="card-body p-3 p-md-4 d-flex flex-column h-100">
                                    <div class="d-flex align-items-start justify-content-between mb-3">
                                        <div class="d-flex align-items-center gap-3">
                                            <div class="rounded-3 d-flex align-items-center justify-content-center flex-shrink-0"
                                                 :style="{background: (scroll.color || '#8b5cf6') + '18', color: scroll.color || '#8b5cf6', width: '44px', height: '44px', borderRadius: '12px'}">
                                                <i class="fa-solid" :class="scroll.icon || 'fa-scroll'" style="font-size: 1.1rem;"></i>
                                            </div>
                                            <div>
                                                <div class="fw-bold text-truncate" style="max-width: 140px;">{{ localize(scroll.name) }}</div>
                                                <div class="text-muted" style="font-size: 0.72rem;">{{ formatVersion(scroll.version) }} · {{ scroll.author || '4YStudio' }}</div>
                                            </div>
                                        </div>
                                    </div>

                                    <p class="text-muted small mb-3" style="line-height: 1.5; height: 3em; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;">
                                        {{ localize(scroll.description) || $t('scrolls.no_desc') }}
                                    </p>

                                    <!-- 分类标签 -->
                                    <div v-if="scroll.category" class="mb-3 d-flex flex-wrap gap-1">
                                        <span class="badge rounded-pill px-2 py-1" style="font-size: 0.62rem; background: var(--c-surface-elevated, #f0f0f0); color: var(--c-text-secondary, #666); border: 1px solid var(--c-border, #ddd);">
                                            {{ getCategoryLabel(scroll.category) }}
                                        </span>
                                    </div>

                                    <!-- 已注册命令 -->
                                    <div v-if="scroll.commands && scroll.commands.filter(c => c && !c.hidden).length" class="mb-2 d-flex flex-wrap gap-1">
                                        <span v-for="cmd in scroll.commands.filter(c => c && !c.hidden).slice(0, 4)" :key="cmd.command"
                                              class="badge rounded-pill px-2 py-1 font-monospace" :title="cmd.description || ''"
                                              style="font-size: 0.62rem; background: rgba(139, 92, 246, 0.12); color: #8b5cf6; border: 1px solid rgba(139, 92, 246, 0.25);">
                                            {{ cmd.usage || cmd.command }}
                                        </span>
                                        <span v-if="scroll.commands.filter(c => c && !c.hidden).length > 4" class="badge rounded-pill px-2 py-1"
                                              style="font-size: 0.62rem; background: rgba(139, 92, 246, 0.08); color: #8b5cf6;">
                                            +{{ scroll.commands.filter(c => c && !c.hidden).length - 4 }}
                                        </span>
                                    </div>

                                    <!-- 错误提示 -->
                                    <div v-if="scroll.error || scroll.lastError" class="mb-2 p-2 rounded-3" style="background: rgba(220,53,69,0.08); border: 1px solid rgba(220,53,69,0.2);">
                                        <div class="d-flex align-items-start gap-2">
                                            <i class="fa-solid fa-circle-exclamation text-danger flex-shrink-0 mt-1" style="font-size: 0.7rem;"></i>
                                            <div class="small text-danger" style="font-size: 0.7rem; line-height: 1.4; word-break: break-all;">
                                                {{ scroll.error || ((scroll.lastError.where || '') + ': ' + (scroll.lastError.message || '')) }}
                                            </div>
                                        </div>
                                    </div>

                                    <!-- Hover Swap 交互容器 -->
                                    <div class="card-hover-swap-container position-relative mt-auto pt-2" style="height: 38px;">
                                        <!-- 常态信息层 (非悬停时显示) -->
                                        <div class="card-info-view w-100 h-100 d-flex align-items-center justify-content-between">
                                            <div class="d-flex align-items-center gap-2">
                                                <span class="status-indicator" :class="(scroll.error || scroll.lastError) ? 'bg-danger' : (scroll.enabled && scroll.active ? 'bg-success' : 'bg-secondary')" style="width: 6px; height: 6px;"></span>
                                                <span class="small" :class="(scroll.error || scroll.lastError) ? 'text-danger' : (scroll.enabled && scroll.active ? 'text-success' : 'text-muted')">
                                                    {{ (scroll.error || scroll.lastError) ? ($t('scrolls.error') || '错误') : (scroll.enabled && scroll.active ? ($t('scrolls.running') || '运行中') : ($t('scrolls.stopped') || '已停止')) }}
                                                </span>
                                            </div>
                                            <div class="small text-muted font-monospace" style="font-size: 0.65rem;">
                                                {{ $t('scrolls.local_scroll') }}
                                            </div>
                                        </div>

                                        <!-- 动作按钮层 (悬停时滑升显示) -->
                                        <div class="card-action-view w-100 h-100 d-flex align-items-center justify-content-end">
                                            <div class="d-flex gap-2 align-items-center">
                                                <button v-if="scroll.hasPanel" class="btn btn-sm btn-outline-primary px-2 py-0" @click="openScrollPanel(scroll)" style="font-size: 0.72rem; border-radius: 8px;" title="卷轴操作面板">
                                                    <i class="fa-solid fa-sliders"></i>
                                                </button>
                                                <button v-if="hasConfigSchema(scroll)" class="btn btn-sm btn-outline-info px-2 py-0" @click="openConfigModal(scroll)" style="font-size: 0.72rem; border-radius: 8px;" :title="$t('scrolls.settings') || '配置'">
                                                    <i class="fa-solid fa-gear"></i>
                                                </button>
                                                <div class="form-check form-switch m-0 me-1">
                                                    <input class="form-check-input cursor-pointer" type="checkbox" :checked="scroll.enabled"
                                                        @change="toggleScroll(scroll)" :disabled="toggling === scroll.id || scroll.compatible === false">
                                                </div>
                                                <button class="btn btn-sm btn-outline-secondary px-2 py-0" @click="exportScroll(scroll)" style="font-size: 0.72rem; border-radius: 8px;" :title="$t('scrolls.export') || '导出'">
                                                    <i class="fa-solid fa-download"></i>
                                                </button>
                                                <button class="btn btn-sm btn-outline-danger px-2 py-0" @click="askUninstall(scroll)" style="font-size: 0.72rem; border-radius: 8px;" :title="$t('scrolls.delete') || '删除'">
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
                    <i class="fa-solid fa-scroll d-block mb-3 opacity-25" style="font-size: 3rem; color: #8b5cf6;"></i>
                    <p class="text-muted mb-0">{{ $t('scrolls.no_scrolls') || '暂无已安装卷轴' }}</p>
                    <p class="text-muted small">{{ $t('scrolls.no_scrolls_hint') || '可以从卷轴市场下载 ZIP 压缩包或自制脚本后上传安装' }}</p>
                </div>
            </div>
        </div>

        <!-- 通用卷轴操作面板：完全由卷轴 getPanel 描述驱动，面板不硬编码任何具体卷轴业务 -->
        <Teleport to="body">
            <Transition name="modal-fade">
                <div v-if="showPanelModal" class="modal fade show" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="closePanelModal" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable my-3 mx-auto px-2 px-md-0" style="max-width: 720px;">
                        <div class="modal-content border-0 shadow-lg overflow-hidden" style="border-radius: 20px; background-color: var(--c-surface); color: var(--c-text-primary);">
                            <div class="modal-header border-0 pb-0 pt-3 pt-md-4 px-3 px-md-4">
                                <h5 class="modal-title fw-bold d-flex align-items-center">
                                    <i class="fa-solid me-2" :class="(panelData && panelData.icon) || 'fa-sliders'" style="color: #8b5cf6 !important;"></i>
                                    <span>{{ (panelData && panelData.title) || (panelScroll && localize(panelScroll.name)) || '卷轴操作面板' }}</span>
                                </h5>
                                <button type="button" class="btn-close" @click="closePanelModal"></button>
                            </div>
                            <div class="modal-body px-3 px-md-4 py-3 py-md-4">
                                <div v-if="panelLoading" class="text-center py-4">
                                    <div class="spinner-border text-primary" role="status"></div>
                                    <div class="text-muted mt-2 small">加载操作面板...</div>
                                </div>
                                <template v-else-if="panelData">
                                    <p v-if="panelData.subtitle" class="text-muted small mb-3">{{ panelData.subtitle }}</p>
                                    <div v-if="panelData.status && panelData.status.length" class="row g-2 mb-3">
                                        <div v-for="(item, idx) in panelData.status" :key="idx" class="col-sm-6">
                                            <div class="p-2 rounded-3 d-flex justify-content-between align-items-center gap-2 h-100" style="background: var(--c-surface-elevated, rgba(0,0,0,0.04)); border: 1px solid var(--c-border, #ddd);">
                                                <span class="text-muted small flex-shrink-0">{{ item.label }}</span>
                                                <span class="small fw-medium text-end" :class="[item.mono ? 'font-monospace' : '', panelValueClass(item.tone)]" style="white-space: pre-wrap; word-break: break-word;">{{ item.value }}</span>
                                            </div>
                                        </div>
                                    </div>
                                    <div v-if="panelData.fields && panelData.fields.length" class="mb-3 d-flex flex-column gap-2">
                                        <template v-for="field in panelData.fields" :key="field.key">
                                            <div v-if="field.type === 'boolean'" class="form-check">
                                                <input class="form-check-input" type="checkbox" :id="'scroll-panel-' + field.key" v-model="panelValues[field.key]" :disabled="field.disabled || panelBusy">
                                                <label class="form-check-label small" :for="'scroll-panel-' + field.key">{{ field.label }}</label>
                                                <div v-if="field.help" class="form-text">{{ field.help }}</div>
                                            </div>
                                            <div v-else-if="field.type === 'select'">
                                                <label class="form-label small fw-medium mb-1">{{ field.label }}</label>
                                                <select class="form-select form-select-sm" v-model="panelValues[field.key]" :disabled="field.disabled || panelBusy">
                                                    <option v-for="opt in (field.options || [])" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                                                </select>
                                                <div v-if="field.help" class="form-text">{{ field.help }}</div>
                                            </div>
                                            <div v-else>
                                                <label class="form-label small fw-medium mb-1">{{ field.label }}</label>
                                                <input class="form-control form-control-sm" :type="field.type === 'number' ? 'number' : 'text'" v-model="panelValues[field.key]" :disabled="field.disabled || panelBusy">
                                                <div v-if="field.help" class="form-text">{{ field.help }}</div>
                                            </div>
                                        </template>
                                    </div>
                                    <div class="d-flex flex-wrap gap-2 pt-3 border-top">
                                        <button v-for="action in (panelData.actions || [])" :key="action.id" type="button"
                                                class="btn btn-sm px-3" :class="'btn-' + (action.style || 'primary')"
                                                :disabled="panelBusy || action.disabled" :title="action.tooltip || ''"
                                                @click="invokePanelAction(action)">
                                            <i v-if="action.icon" class="fa-solid me-1" :class="action.icon"></i>{{ action.label }}
                                        </button>
                                        <button type="button" class="btn btn-sm btn-outline-secondary px-3 ms-auto" @click="loadScrollPanel(false)" :disabled="panelBusy || panelLoading">
                                            <i class="fa-solid fa-rotate me-1"></i>刷新
                                        </button>
                                    </div>
                                </template>
                                <div v-else class="text-muted small">该卷轴暂未提供操作面板。</div>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

        <!-- 模态框: 安装卷轴 (免责协议 -> 上传解析 -> 预览确认) -->
        <Teleport to="body">
            <Transition name="modal-fade">
                <div class="modal fade show" v-if="showInstallModal" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="closeInstallModal" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable my-3 mx-auto px-2 px-md-0" style="max-width: 680px;">
                        <div class="modal-content border-0 shadow-lg overflow-hidden" style="border-radius: 20px; background-color: var(--c-surface); color: var(--c-text-primary);">
                            <div class="modal-header border-0 pb-0 pt-3 pt-md-4 px-3 px-md-4">
                                <h5 class="modal-title fw-bold d-flex align-items-center">
                                    <i class="fa-solid me-2" :class="analysisResult ? (analysisResult.isUpdate ? 'fa-arrows-rotate text-info' : 'fa-check-circle text-primary') : (!disclaimerAccepted ? 'fa-shield-halved text-warning' : 'fa-plus-circle text-primary')" style="color: #8b5cf6 !important;"></i>
                                    <span v-if="!disclaimerAccepted">{{ $t('scrolls.disclaimer_title') }}</span>
                                    <span v-else-if="analysisResult">{{ analysisResult.isUpdate ? $t('scrolls.update_title', { name: localize(analysisResult.manifest?.name) }) : $t('scrolls.install_confirm_title') }}</span>
                                    <span v-else>{{ $t('scrolls.install') }}</span>
                                </h5>
                                <button type="button" class="btn-close" @click="closeInstallModal"></button>
                            </div>
                            <div class="modal-body px-3 px-md-4 py-3 py-md-4">
                                <!-- 阶段 1: 免责协议 -->
                                <div v-if="!disclaimerAccepted" class="text-center py-3">
                                    <div class="rounded-3 d-inline-flex align-items-center justify-content-center bg-warning-subtle text-warning mb-3" style="width: 64px; height: 64px; border-radius: 16px !important;">
                                        <i class="fa-solid fa-shield-halved" style="font-size: 1.5rem;"></i>
                                    </div>
                                    <h6 class="fw-bold mb-3">{{ $t('scrolls.disclaimer_title') }}</h6>
                                    <div class="text-start p-3 disclaimer-box rounded-3 mb-3 small" style="line-height: 1.6; max-height: 200px; overflow-y: auto; background: var(--c-surface-elevated, rgba(0,0,0,0.05)); border: 1px solid var(--c-border, #ddd);">
                                        <p class="mb-2">{{ $t('scrolls.disclaimer_line1') }}</p>
                                        <p class="mb-2">{{ $t('scrolls.disclaimer_line2') }}</p>
                                        <p class="mb-0">{{ $t('scrolls.disclaimer_line3') }}</p>
                                    </div>
                                    <div class="form-check d-inline-block text-start mb-0">
                                        <input type="checkbox" class="form-check-input" id="scrollDisclaimerCheck" v-model="disclaimerChecked">
                                        <label class="form-check-label small fw-medium" for="scrollDisclaimerCheck">{{ $t('scrolls.disclaimer_confirm') }}</label>
                                    </div>
                                </div>

                                <!-- 阶段 3: 预览详情确认卡片 -->
                                <div v-else-if="analysisResult">
                                    <div class="p-4 rounded-4 mb-3 border shadow-sm" :class="analysisResult.isUpdate ? 'bg-info-subtle border-info-subtle' : 'bg-primary-subtle border-primary-subtle'" style="background-color: var(--c-surface-elevated) !important;">
                                        <div class="d-flex align-items-start gap-3">
                                            <div class="rounded-3 d-flex align-items-center justify-content-center flex-shrink-0 shadow-sm"
                                                 :style="{background: (analysisResult.manifest?.color || '#8b5cf6') + '20', color: analysisResult.manifest?.color || '#8b5cf6', width: '56px', height: '56px', borderRadius: '16px'}">
                                                <i class="fa-solid" :class="analysisResult.manifest?.icon || 'fa-scroll'" style="font-size: 1.6rem;"></i>
                                            </div>
                                            <div class="flex-grow-1">
                                                <div class="d-flex align-items-center gap-2 mb-1 flex-wrap">
                                                    <h5 class="fw-bold mb-0">{{ localize(analysisResult.manifest?.name) }}</h5>
                                                    <span class="badge rounded-pill text-white" :style="{background: analysisResult.isUpdate ? '#06b6d4' : '#8b5cf6'}">
                                                        {{ analysisResult.isUpdate ? $t('scrolls.update_badge') : $t('scrolls.new_badge') }}
                                                    </span>
                                                </div>
                                                <p class="text-muted small mb-2" style="line-height: 1.5;">{{ localize(analysisResult.manifest?.description) || $t('scrolls.no_desc') }}</p>
                                                <div class="d-flex flex-wrap gap-3 small text-muted">
                                                    <span><i class="fa-solid fa-code-branch me-1"></i>{{ formatVersion(analysisResult.manifest?.version) }}</span>
                                                    <span><i class="fa-solid fa-user me-1"></i>{{ analysisResult.manifest?.author || '4YStudio' }}</span>
                                                    <span v-if="analysisResult.manifest?.category"><i class="fa-solid fa-tag me-1"></i>{{ getCategoryLabel(analysisResult.manifest?.category) }}</span>
                                                </div>
                                            </div>
                                        </div>

                                        <!-- 版本对比 -->
                                        <div v-if="analysisResult.isUpdate && analysisResult.existing" class="mt-3 p-3 rounded-3 border" style="background: var(--c-surface);">
                                            <h6 class="fw-bold small mb-2"><i class="fa-solid fa-clock-rotate-left me-1"></i>{{ $t('scrolls.update_comparison') }}</h6>
                                            <div class="row g-2 text-center align-items-center">
                                                <div class="col-5">
                                                    <div class="small text-muted">{{ $t('scrolls.current_version') }}</div>
                                                    <div class="fw-bold text-danger">{{ formatVersion(analysisResult.existing.version || analysisResult.existing.manifest?.version) }}</div>
                                                </div>
                                                <div class="col-2 d-flex align-items-center justify-content-center">
                                                    <i class="fa-solid fa-arrow-right text-muted"></i>
                                                </div>
                                                <div class="col-5">
                                                    <div class="small text-muted">{{ $t('scrolls.new_version') }}</div>
                                                    <div class="fw-bold text-success">{{ formatVersion(analysisResult.manifest?.version) }}</div>
                                                </div>
                                            </div>
                                            <div v-if="analysisResult.manifest?.version && (analysisResult.existing.version || analysisResult.existing.manifest?.version) && compareVersions(analysisResult.manifest.version, analysisResult.existing.version || analysisResult.existing.manifest.version) < 0" class="mt-2 text-center text-warning small fw-bold">
                                                <i class="fa-solid fa-triangle-exclamation me-1"></i>{{ $t('scrolls.downgrade_warning') }}
                                            </div>
                                        </div>

                                        <!-- 参数配置概览 -->
                                        <div v-if="analysisResult.manifest?.configSchema && Object.keys(analysisResult.manifest.configSchema).length > 0" class="mt-3 p-3 rounded-3 border" style="background: var(--c-surface);">
                                            <h6 class="fw-bold small mb-2" style="color: #8b5cf6;"><i class="fa-solid fa-sliders me-1"></i>{{ $t('scrolls.config_schema_title') }}</h6>
                                            <div class="d-flex flex-wrap gap-1">
                                                <span v-for="(item, key) in analysisResult.manifest.configSchema" :key="key"
                                                      class="badge rounded-pill px-2 py-1" style="font-size: 0.68rem; background: rgba(139, 92, 246, 0.1); color: #8b5cf6; border: 1px solid rgba(139, 92, 246, 0.25);">
                                                    {{ item.title || item.label || key }}
                                                </span>
                                            </div>
                                        </div>
                                    </div>

                                    <div class="alert alert-info border-0 rounded-3 small mb-0">
                                        <i class="fa-solid fa-circle-info me-2"></i>{{ $t('scrolls.install_confirm_hint') }}
                                    </div>
                                </div>

                                <!-- 阶段 2: 选择文件与上传解析 -->
                                <div v-else>
                                    <!-- 引导卡片：前往官方卷轴市场 -->
                                    <div class="p-3 rounded-4 mb-4 d-flex flex-column flex-sm-row align-items-sm-center justify-content-between gap-3"
                                         style="background: rgba(139, 92, 246, 0.08); border: 1px solid rgba(139, 92, 246, 0.2);">
                                        <div class="d-flex align-items-center gap-2.5">
                                            <div class="p-2 rounded-3 bg-white bg-opacity-10 d-flex align-items-center justify-content-center" style="color: #8b5cf6;">
                                                <i class="fa-solid fa-store fa-lg"></i>
                                            </div>
                                            <div>
                                                <div class="fw-bold small" style="color: #8b5cf6;">{{ $t('scrolls.market_title') }}</div>
                                                <div class="text-muted small" style="font-size: 0.75rem;">{{ $t('scrolls.market_desc') }}</div>
                                            </div>
                                        </div>
                                        <a href="https://4ystudio.github.io/4YPanel/scrolls-market.html" target="_blank" class="btn btn-sm btn-outline-primary rounded-pill px-3 py-1.5 flex-shrink-0 fw-bold">
                                            <span>{{ $t('scrolls.market_link') }}</span>
                                            <i class="fa-solid fa-arrow-up-right-from-square ms-1" style="font-size: 0.72rem;"></i>
                                        </a>
                                    </div>

                                    <!-- 上传 ZIP -->
                                    <div class="mb-4 text-center">
                                        <div class="rounded-circle mx-auto d-flex align-items-center justify-content-center mb-3"
                                             style="width: 64px; height: 64px; background: rgba(139, 92, 246, 0.12); color: #8b5cf6;">
                                            <i class="fa-solid fa-cloud-arrow-up" style="font-size: 1.5rem;"></i>
                                        </div>
                                        <p class="text-muted small px-3">{{ $t('scrolls.upload_desc') }}</p>
                                    </div>

                                    <div class="mb-3">
                                        <label class="form-label small fw-bold text-muted">{{ $t('scrolls.install_file_label') }}</label>
                                        <div class="input-group">
                                            <input type="file" class="form-control" ref="installFileInput" accept=".zip" @change="handleFileChange" style="border-radius: 12px;">
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <div class="modal-footer border-0 pt-0 pb-3 pb-md-4 px-3 px-md-4">
                                <button type="button" class="btn btn-outline-secondary rounded-pill px-4" @click="closeInstallModal" :disabled="installing || analyzing">
                                    {{ $t('common.cancel') }}
                                </button>

                                <!-- 阶段 1 按钮 -->
                                <button v-if="!disclaimerAccepted" type="button" class="btn btn-warning rounded-pill px-4 fw-bold" :disabled="!disclaimerChecked" @click="acceptDisclaimer">
                                    <i class="fa-solid fa-check me-1"></i>{{ $t('scrolls.disclaimer_agree') }}
                                </button>

                                <!-- 阶段 3 按钮 -->
                                <template v-else-if="analysisResult">
                                    <button type="button" class="btn btn-outline-secondary rounded-pill px-3" @click="reselectFile" :disabled="installing">
                                        <i class="fa-solid fa-arrow-rotate-left me-1"></i>{{ $t('common.reset') }}
                                    </button>
                                    <button type="button" class="btn btn-primary rounded-pill px-4 fw-bold shadow-sm" :disabled="installing" @click="confirmInstall">
                                        <span v-if="installing" class="spinner-border spinner-border-sm me-1"></span>
                                        <i v-else class="fa-solid fa-check-circle me-1"></i>
                                        <span>{{ analysisResult.isUpdate ? $t('scrolls.confirm_update') : $t('scrolls.confirm_install') }}</span>
                                    </button>
                                </template>

                                <!-- 阶段 2 按钮 -->
                                <button v-else type="button" class="btn btn-primary rounded-pill px-4 fw-bold shadow-sm" :disabled="!hasFile || analyzing" @click="startUpload">
                                    <span v-if="analyzing" class="spinner-border spinner-border-sm me-1"></span>
                                    <i v-else class="fa-solid fa-magnifying-glass-arrow-right me-1"></i>
                                    <span>{{ analyzing ? $t('scrolls.analyzing') : $t('scrolls.upload_analyze') }}</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

        <!-- 模态框: 配置参数 Schema Modal -->
        <Teleport to="body">
            <Transition name="modal-fade">
                <div class="modal fade show" v-if="showConfigModal" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="showConfigModal = false" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable my-3 mx-auto px-2 px-md-0" style="max-width: 540px;">
                        <div class="modal-content border-0 shadow-lg" style="border-radius: 20px; background-color: var(--c-surface); color: var(--c-text-primary);">
                            <div class="modal-header border-0 pb-0 pt-3 pt-md-4 px-3 px-md-4">
                                <h5 class="modal-title fw-bold d-flex align-items-center gap-2">
                                    <i class="fa-solid fa-sliders" style="color: #8b5cf6;"></i>
                                    <span>{{ $t('scrolls.settings') || '配置卷轴' }}: {{ localize(currentScroll?.name) }}</span>
                                </h5>
                                <button type="button" class="btn-close" @click="showConfigModal = false"></button>
                            </div>
                            <div class="modal-body px-3 px-md-4 py-3 py-md-4">
                                <form @submit.prevent="saveScrollConfig">
                                    <div v-for="field in currentSchemaFields" :key="field.key" class="mb-3">
                                        <label class="form-label small fw-bold mb-1">{{ field.title || field.label || field.key }}</label>
                                        <div v-if="field.description" class="form-text small mb-1 text-muted" style="font-size: 0.75rem;">
                                            {{ field.description }}
                                        </div>
                                        
                                        <!-- 文本输入 -->
                                        <input v-if="field.type === 'string'" type="text"
                                               class="form-control form-control-sm rounded-3"
                                               v-model="configFormData[field.key]" />
                                        
                                        <!-- 数值输入 -->
                                        <input v-else-if="field.type === 'number'" type="number"
                                               class="form-control form-control-sm rounded-3"
                                               :min="field.min" :max="field.max"
                                               v-model.number="configFormData[field.key]" />
                                        
                                        <!-- 开关切换 -->
                                        <div v-else-if="field.type === 'boolean'" class="form-check form-switch mt-1">
                                            <input class="form-check-input cursor-pointer" type="checkbox" role="switch"
                                                   v-model="configFormData[field.key]" />
                                        </div>

                                        <!-- 下拉选择 -->
                                        <select v-else-if="field.type === 'select'" class="form-select form-select-sm rounded-3"
                                                v-model="configFormData[field.key]">
                                            <option v-for="opt in field.options" :key="opt.value" :value="opt.value">
                                                {{ opt.label || opt.value }}
                                            </option>
                                        </select>
                                    </div>
                                    <div class="d-flex justify-content-end gap-2 mt-4">
                                        <button type="button" class="btn btn-sm btn-outline-secondary rounded-pill px-4" @click="showConfigModal = false">
                                            {{ $t('common.cancel') || '取消' }}
                                        </button>
                                        <button type="submit" class="btn btn-sm btn-primary rounded-pill px-4 fw-bold shadow-sm" :disabled="savingConfig">
                                            <i class="fa-solid" :class="savingConfig ? 'fa-spinner fa-spin' : 'fa-check'"></i>
                                            <span class="ms-1">{{ $t('common.save') || '保存' }}</span>
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

        <!-- 模态框: 卷轴系统设置（指令反馈策略等实例级行为） -->
        <Teleport to="body">
            <Transition name="modal-fade">
                <div class="modal fade show scroll-sys-modal" v-if="showSysSettings" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="closeSysSettings" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable my-3 mx-auto px-2 px-md-0" style="max-width: 560px;">
                        <div class="modal-content border-0 shadow-lg">
                            <div class="modal-header border-0 pb-0 pt-3 pt-md-4 px-3 px-md-4 align-items-start">
                                <div class="pe-2">
                                    <h5 class="modal-title fw-bold d-flex align-items-center gap-2">
                                        <i class="fa-solid fa-sliders" style="color: #8b5cf6;"></i>
                                        <span>{{ $t('scrolls.sys_settings_title') }}</span>
                                    </h5>
                                    <div class="text-muted mt-1" style="font-size: 0.75rem; line-height: 1.5;">
                                        {{ $t('scrolls.sys_settings_subtitle') }}
                                    </div>
                                </div>
                                <button type="button" class="btn-close" @click="closeSysSettings"></button>
                            </div>
                            <div class="modal-body px-3 px-md-4 py-3 py-md-4">
                                <div v-if="sysLoading" class="text-center py-5">
                                    <div class="spinner-border text-primary" role="status"></div>
                                    <div class="text-muted mt-2 small">{{ $t('common.loading') }}</div>
                                </div>
                                <template v-else>
                                    <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
                                        <h6 class="fw-bold mb-0 d-flex align-items-center gap-2" style="font-size: 0.85rem;">
                                            <i class="fa-solid fa-terminal" style="color: #8b5cf6;"></i>
                                            {{ $t('scrolls.feedback_section') }}
                                        </h6>
                                        <span class="badge rounded-pill" style="background: rgba(139, 92, 246, 0.14); color: #8b5cf6; font-size: 0.66rem; font-weight: 600;">
                                            <i class="fa-solid fa-cube me-1"></i>{{ currentInstanceName }}
                                        </span>
                                    </div>
                                    <p class="text-muted mb-3" style="font-size: 0.75rem; line-height: 1.6;">
                                        {{ $t('scrolls.feedback_section_desc') }}
                                    </p>

                                    <div class="scroll-sys-options">
                                        <label v-for="opt in feedbackOptions" :key="opt.value"
                                               class="scroll-sys-option"
                                               :class="{'is-active': sysSettings.commandFeedback === opt.value}">
                                            <input type="radio" name="scrollCommandFeedback" :value="opt.value" v-model="sysSettings.commandFeedback">
                                            <span class="scroll-sys-option-icon"><i class="fa-solid" :class="opt.icon"></i></span>
                                            <span class="flex-grow-1">
                                                <span class="d-flex align-items-center gap-2 flex-wrap">
                                                    <span class="scroll-sys-option-title">{{ $t(opt.label) }}</span>
                                                    <span v-if="opt.recommended" class="badge rounded-pill"
                                                          style="font-size: 0.6rem; font-weight: 600; background: rgba(34, 197, 94, 0.15); color: #22c55e; border: 1px solid rgba(34, 197, 94, 0.3);">
                                                        {{ $t('scrolls.feedback_recommended') }}
                                                    </span>
                                                </span>
                                                <span class="scroll-sys-option-desc d-block">{{ $t(opt.desc) }}</span>
                                            </span>
                                            <span class="scroll-sys-radio"></span>
                                        </label>
                                    </div>

                                    <div v-if="sysLoaderWarning" class="alert alert-warning border-0 rounded-3 small mt-3 mb-0 d-flex align-items-start gap-2 animate-in"
                                         style="font-size: 0.75rem; line-height: 1.55;">
                                        <i class="fa-solid fa-triangle-exclamation mt-1"></i>
                                        <span>{{ sysLoaderWarning }}</span>
                                    </div>

                                    <div class="mt-3">
                                        <h6 class="fw-bold mb-0 d-flex align-items-center gap-2" style="font-size: 0.85rem;">
                                            <i class="fa-solid fa-terminal" style="color: #8b5cf6;"></i>
                                            {{ $t('scrolls.console_section') }}
                                        </h6>
                                        <p class="text-muted mb-2 mt-1" style="font-size: 0.75rem; line-height: 1.6;">
                                            {{ $t('scrolls.console_section_desc') }}
                                        </p>
                                        <div class="scroll-sys-options">
                                            <label class="scroll-sys-option scroll-sys-toggle" :class="{'is-active': sysSettings.hideCommandOutput}">
                                                <span class="scroll-sys-option-icon"><i class="fa-solid fa-eye-slash"></i></span>
                                                <span class="flex-grow-1">
                                                    <span class="scroll-sys-option-title">{{ $t('scrolls.hide_command_output') }}</span>
                                                    <span class="scroll-sys-option-desc d-block">{{ $t('scrolls.hide_command_output_desc') }}</span>
                                                </span>
                                                <span class="form-check form-switch m-0 scroll-sys-switch">
                                                    <input class="form-check-input cursor-pointer" type="checkbox" v-model="sysSettings.hideCommandOutput">
                                                </span>
                                            </label>
                                        </div>
                                    </div>

                                    <div class="mt-3">
                                        <div class="text-muted mb-2 fw-semibold" style="font-size: 0.7rem; letter-spacing: 0.02em;">
                                            <i class="fa-solid fa-gauge-high me-1"></i>{{ $t('scrolls.sys_runtime_title') }}
                                        </div>
                                        <div class="d-flex gap-2">
                                            <div class="scroll-sys-stat">
                                                <div class="scroll-sys-stat-label">{{ $t('scrolls.sys_stat_scrolls') }}</div>
                                                <div class="scroll-sys-stat-value">{{ sysRuntime.enabledScrolls || 0 }}</div>
                                            </div>
                                            <div class="scroll-sys-stat">
                                                <div class="scroll-sys-stat-label">{{ $t('scrolls.sys_stat_server') }}</div>
                                                <div class="scroll-sys-stat-value" :class="sysRuntime.serverRunning ? 'text-success' : 'text-muted'">
                                                    {{ sysRuntime.serverRunning ? $t('scrolls.running') : $t('scrolls.stopped') }}
                                                </div>
                                            </div>
                                            <div class="scroll-sys-stat">
                                                <div class="scroll-sys-stat-label">{{ $t('scrolls.sys_stat_feedback') }}</div>
                                                <div class="scroll-sys-stat-value" :style="{ color: feedbackStateColor }">{{ feedbackStateText }}</div>
                                            </div>
                                        </div>
                                    </div>

                                    <div class="mt-3">
                                        <div class="text-muted mb-2 fw-semibold" style="font-size: 0.7rem; letter-spacing: 0.02em;">
                                            <i class="fa-solid fa-plug-circle-bolt me-1"></i>原生桥状态
                                        </div>
                                        <div class="p-2 rounded-3 small" style="background: rgba(139, 92, 246, 0.08); font-size: 0.72rem; line-height: 1.7;">
                                            <div>
                                                模式：
                                                <strong :style="{ color: sysRuntime.bridge?.native ? '#22c55e' : '#f59e0b' }">
                                                    {{ sysRuntime.bridge?.native ? '原生 (MSMP 已连接)' : '降级 (命令 + 日志)' }}
                                                </strong>
                                            </div>
                                            <div>
                                                MSMP：
                                                <span v-if="sysRuntime.bridge?.smp?.connected">已连接 · 协议 {{ sysRuntime.bridge.smp.protocolVersion || '未知' }}</span>
                                                <span v-else class="text-muted">未连接{{ sysRuntime.bridge?.smp?.lastError ? (' · ' + sysRuntime.bridge.smp.lastError) : '' }}</span>
                                            </div>
                                            <div>
                                                RCON：
                                                <span v-if="sysRuntime.bridge?.rcon?.connected">已连接 (127.0.0.1:{{ sysRuntime.bridge.rcon.port }})</span>
                                                <span v-else class="text-muted">未连接{{ sysRuntime.bridge?.rcon?.lastError ? (' · ' + sysRuntime.bridge.rcon.lastError) : '' }}</span>
                                            </div>
                                            <div>可用能力数：{{ sysRuntime.bridge?.capabilities?.length || 0 }}</div>
                                        </div>
                                    </div>

                                    <div class="scroll-sys-note p-2 mt-3 d-flex align-items-start gap-2">
                                        <i class="fa-solid fa-circle-info mt-1" style="color: #8b5cf6;"></i>
                                        <span>{{ $t('scrolls.sys_apply_hint') }}</span>
                                    </div>
                                </template>
                            </div>
                            <div class="modal-footer border-0 pt-0 pb-3 pb-md-4 px-3 px-md-4">
                                <button type="button" class="btn btn-outline-secondary rounded-pill px-4" @click="closeSysSettings" :disabled="savingSettings">
                                    {{ $t('common.cancel') }}
                                </button>
                                <button type="button" class="btn btn-primary rounded-pill px-4 fw-bold shadow-sm"
                                        :disabled="savingSettings || sysLoading" @click="saveSysSettings">
                                    <span v-if="savingSettings" class="spinner-border spinner-border-sm me-1"></span>
                                    <i v-else class="fa-solid fa-check me-1"></i>
                                    <span>{{ $t('scrolls.sys_save_apply') }}</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

        <!-- 模态框: 删除确认 Modal -->
        <Teleport to="body">
            <Transition name="modal-fade">
                <div class="modal fade show" v-if="showUninstallConfirm" style="display: block; z-index: 1050;">
                    <div class="modal-backdrop fade show" @click="showUninstallConfirm = false" style="z-index: -1;"></div>
                    <div class="modal-dialog modal-dialog-centered">
                        <div class="modal-content border-0 shadow-lg" style="border-radius: 20px; background-color: var(--c-surface); color: var(--c-text-primary);">
                            <div class="modal-body p-4 text-center">
                                <div class="rounded-circle bg-danger bg-opacity-10 text-danger mx-auto d-flex align-items-center justify-content-center mb-3" style="width: 64px; height: 64px;">
                                    <i class="fa-solid fa-trash-can fa-2x"></i>
                                </div>
                                <h5 class="fw-bold mb-2">{{ $t('scrolls.delete_title') || '卸载卷轴' }}</h5>
                                <p class="text-muted small mb-4">
                                    {{ $t('scrolls.delete_confirm', { name: localize(scrollToUninstall?.name) }) }}
                                </p>
                                <div class="d-flex justify-content-center gap-2">
                                    <button class="btn btn-outline-secondary rounded-pill px-4" @click="showUninstallConfirm = false">
                                        {{ $t('common.cancel') }}
                                    </button>
                                    <button class="btn btn-danger rounded-pill px-4 fw-bold shadow-sm" @click="confirmUninstall">
                                        {{ $t('common.delete') }}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </Transition>
        </Teleport>

        <!-- 移动端悬浮球工具栏 -->
        <div v-if="mobileToolbarOpen" class="mobile-fab-backdrop d-md-none" @click="mobileToolbarOpen = false"></div>
        <div class="mobile-action-panel d-md-none" :class="{ open: mobileToolbarOpen }">
            <div class="mobile-action-grid">
                <button type="button" class="mobile-action-item" @click="openInstallModal(); mobileToolbarOpen = false">
                    <i class="fa-solid fa-plus-circle text-primary"></i>{{ $t('scrolls.install') }}
                </button>
                <button type="button" class="mobile-action-item" @click="openSysSettings(); mobileToolbarOpen = false">
                    <i class="fa-solid fa-gear text-secondary"></i>{{ $t('scrolls.sys_settings') }}
                </button>
                <a href="https://4ystudio.github.io/4YPanel/scrolls-market.html" target="_blank" class="mobile-action-item" @click="mobileToolbarOpen = false">
                    <i class="fa-solid fa-store text-info"></i>{{ $t('scrolls.market_button') }}
                </a>
                <a href="https://4ystudio.github.io/4YPanel/scrolls-guide/" target="_blank" class="mobile-action-item" @click="mobileToolbarOpen = false">
                    <i class="fa-solid fa-book text-primary"></i>{{ $t('scrolls.guide_button') }}
                </a>
            </div>
        </div>
        <button type="button" class="mobile-action-fab d-md-none" :class="{ active: mobileToolbarOpen }" @click="mobileToolbarOpen = !mobileToolbarOpen" :aria-label="$t('common.actions')">
            <i class="fa-solid fa-scroll"></i>
        </button>
    </div>
    `,
    setup() {
        const t = createI18n(store);
        const loading = ref(false);
        const mobileToolbarOpen = ref(false);
        const scrolls = ref([]);
        const toggling = ref(null);

        // 通用卷轴操作面板（由卷轴服务返回描述，面板不做任何具体卷轴硬编码）
        const showPanelModal = ref(false);
        const panelScroll = ref(null);
        const panelData = ref(null);
        const panelLoading = ref(false);
        const panelBusy = ref(false);
        const panelValues = reactive({});
        let panelTimer = null;

        // 安装弹窗
        const showInstallModal = ref(false);
        const installFileInput = ref(null);
        const hasFile = ref(false);
        const installing = ref(false);
        const analyzing = ref(false);
        const disclaimerAccepted = ref(localStorage.getItem('scroll_disclaimer_accepted') === 'true');
        const disclaimerChecked = ref(false);
        const analysisResult = ref(null);

        // 配置弹窗
        const showConfigModal = ref(false);
        const currentScroll = ref(null);
        const configFormData = reactive({});
        const savingConfig = ref(false);

        // 卸载弹窗
        const showUninstallConfirm = ref(false);
        const scrollToUninstall = ref(null);

        // 卷轴系统设置弹窗（实例级行为策略）
        const showSysSettings = ref(false);
        const sysLoading = ref(false);
        const savingSettings = ref(false);
        const sysSettings = reactive({ commandFeedback: 'auto', hideCommandOutput: false });
        const sysRuntime = reactive({
            serverRunning: false,
            serverStatus: 'stopped',
            enabledScrolls: 0,
            silenced: false,
            effectiveSilence: false,
            mode: 'auto',
            bridge: {
                native: false,
                smp: { connected: false, protocolVersion: null, lastError: null },
                rcon: { connected: false, port: null, lastError: null },
                capabilities: []
            }
        });

        const feedbackOptions = [
            { value: 'auto', icon: 'fa-wand-magic-sparkles', label: 'scrolls.feedback_auto', desc: 'scrolls.feedback_auto_desc', recommended: true },
            { value: 'silent', icon: 'fa-volume-xmark', label: 'scrolls.feedback_silent', desc: 'scrolls.feedback_silent_desc' },
            { value: 'native', icon: 'fa-server', label: 'scrolls.feedback_native', desc: 'scrolls.feedback_native_desc' }
        ];

        const currentLoaderType = computed(() => {
            const inst = store.instanceList?.find(i => i.id === store.currentInstanceId);
            return (inst?.loaderType || '').toLowerCase();
        });

        const isPluginOrModLoader = computed(() => {
            const lt = currentLoaderType.value;
            return !!lt && ['paper', 'purpur', 'spigot', 'bukkit', 'forge', 'neoforge', 'fabric', 'quilt'].includes(lt);
        });

        const sysLoaderWarning = computed(() => {
            if (!isPluginOrModLoader.value) return '';
            if (sysSettings.commandFeedback !== 'silent') return '';
            const labelMap = {
                paper: 'Paper', purpur: 'Purpur', spigot: 'Spigot', bukkit: 'Bukkit',
                forge: 'Forge', neoforge: 'NeoForge', fabric: 'Fabric', quilt: 'Quilt'
            };
            return t('scrolls.sys_loader_warning', { loader: labelMap[currentLoaderType.value] || currentLoaderType.value });
        });

        const feedbackStateText = computed(() => {
            if (sysSettings.commandFeedback === 'native') return t('scrolls.sys_stat_native');
            if (sysRuntime.silenced) return t('scrolls.sys_stat_silenced');
            return t('scrolls.sys_stat_normal');
        });

        const feedbackStateColor = computed(() => {
            if (sysSettings.commandFeedback === 'native') return 'var(--c-text-secondary)';
            if (sysRuntime.silenced) return '#f59e0b';
            return '#22c55e';
        });

        const applySysPayload = (data) => {
            if (data && data.settings) {
                if (data.settings.commandFeedback) {
                    sysSettings.commandFeedback = data.settings.commandFeedback;
                }
                sysSettings.hideCommandOutput = !!data.settings.hideCommandOutput;
            }
            if (data && data.runtime) {
                sysRuntime.serverRunning = !!data.runtime.serverRunning;
                sysRuntime.serverStatus = data.runtime.serverStatus || 'stopped';
                sysRuntime.enabledScrolls = data.runtime.enabledScrolls || 0;
                sysRuntime.silenced = !!data.runtime.silenced;
                sysRuntime.effectiveSilence = !!data.runtime.effectiveSilence;
                sysRuntime.mode = data.runtime.mode || sysSettings.commandFeedback;
                if (data.runtime.bridge) {
                    sysRuntime.bridge = {
                        native: !!data.runtime.bridge.native,
                        smp: data.runtime.bridge.smp || { connected: false, protocolVersion: null, lastError: null },
                        rcon: data.runtime.bridge.rcon || { connected: false, port: null, lastError: null },
                        capabilities: data.runtime.bridge.capabilities || []
                    };
                }
            }
        };

        const loadSysSettings = async () => {
            sysLoading.value = true;
            try {
                const res = await api.get('/api/scrolls/settings');
                applySysPayload(res.data);
            } catch (err) {
                showToast(err.response?.data?.error || 'scrolls.sys_load_failed', 'error');
            } finally {
                sysLoading.value = false;
            }
        };

        const openSysSettings = async () => {
            showSysSettings.value = true;
            await loadSysSettings();
        };

        const closeSysSettings = () => {
            if (savingSettings.value) return;
            showSysSettings.value = false;
        };

        const saveSysSettings = async () => {
            savingSettings.value = true;
            try {
                const res = await api.post('/api/scrolls/settings', {
                    commandFeedback: sysSettings.commandFeedback,
                    hideCommandOutput: !!sysSettings.hideCommandOutput
                });
                applySysPayload(res.data);
                showToast('scrolls.sys_saved', 'success');
                showSysSettings.value = false;
            } catch (err) {
                showToast(err.response?.data?.error || 'scrolls.sys_save_failed', 'error');
            } finally {
                savingSettings.value = false;
            }
        };

        function localize(val) {
            if (!val) return '';
            if (typeof val === 'object') {
                return val[store.lang] || val['zh'] || val['en'] || Object.values(val)[0] || '';
            }
            return String(val);
        }

        function formatVersion(ver) {
            if (!ver) return '未知';
            const s = String(ver).trim();
            return s.startsWith('v') || s.startsWith('V') ? s : `v${s}`;
        }

        function compareVersions(v1, v2) {
            if (!v1 || !v2) return 0;
            const parse = (v) => String(v).replace(/^[vV]/, '').split('.').map(n => parseInt(n, 10) || 0);
            const p1 = parse(v1);
            const p2 = parse(v2);
            for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
                const a = p1[i] || 0;
                const b = p2[i] || 0;
                if (a > b) return 1;
                if (a < b) return -1;
            }
            return 0;
        }

        function getCategoryLabel(cat) {
            const map = {
                tools: '系统运维',
                interactive: '玩家互动',
                utility: '实用工具'
            };
            return map[cat] || cat || '通用';
        }

        const fetchScrolls = async () => {
            loading.value = true;
            try {
                const res = await api.get('/api/scrolls');
                scrolls.value = res.data.scrolls || [];
            } catch (err) {
                showToast(err.response?.data?.error || '获取卷轴列表失败', 'error');
            } finally {
                loading.value = false;
            }
        };

        const panelValueClass = (tone) => {
            if (tone === 'danger') return 'text-danger fw-bold';
            if (tone === 'warning') return 'text-warning fw-bold';
            if (tone === 'success') return 'text-success fw-bold';
            return '';
        };

        const stopPanelTimer = () => {
            if (panelTimer) { clearInterval(panelTimer); panelTimer = null; }
        };

        const schedulePanelTimer = () => {
            stopPanelTimer();
            const ms = Number(panelData.value && panelData.value.refreshMs);
            if (showPanelModal.value && Number.isFinite(ms) && ms >= 1000) {
                panelTimer = setInterval(() => { loadScrollPanel(true); }, Math.min(60000, ms));
            }
        };

        const syncPanelValues = (panel) => {
            const fields = (panel && Array.isArray(panel.fields)) ? panel.fields : [];
            const keys = new Set(fields.map(f => f.key));
            for (const key of Object.keys(panelValues)) {
                if (!keys.has(key)) delete panelValues[key];
            }
            for (const field of fields) {
                const has = Object.prototype.hasOwnProperty.call(panelValues, field.key);
                if (!has) {
                    panelValues[field.key] = field.default !== undefined ? field.default : (field.type === 'boolean' ? false : '');
                } else if (field.type === 'select' && Array.isArray(field.options)) {
                    const on = field.options.some(o => o.value === panelValues[field.key]);
                    if (!on) panelValues[field.key] = field.default !== undefined ? field.default : (field.options[0] ? field.options[0].value : '');
                }
            }
        };

        const loadScrollPanel = async (silent = false) => {
            if (!panelScroll.value) return;
            if (!silent) panelLoading.value = true;
            try {
                const res = await api.get('/api/scrolls/' + panelScroll.value.id + '/panel');
                panelData.value = res.data && res.data.panel ? res.data.panel : null;
                syncPanelValues(panelData.value);
                schedulePanelTimer();
            } catch (err) {
                if (!silent) {
                    showToast(err.response?.data?.error || '加载卷轴操作面板失败', 'error');
                    closePanelModal();
                }
            } finally {
                if (!silent) panelLoading.value = false;
            }
        };

        const openScrollPanel = async (scroll) => {
            panelScroll.value = scroll;
            panelData.value = null;
            Object.keys(panelValues).forEach(k => delete panelValues[k]);
            showPanelModal.value = true;
            await loadScrollPanel(false);
        };

        const closePanelModal = () => {
            stopPanelTimer();
            showPanelModal.value = false;
            panelScroll.value = null;
            panelData.value = null;
            Object.keys(panelValues).forEach(k => delete panelValues[k]);
        };

        const invokePanelAction = async (action) => {
            if (!panelScroll.value || !action || panelBusy.value) return;
            if (action.confirm && !window.confirm(action.confirm)) return;
            panelBusy.value = true;
            try {
                const res = await api.post('/api/scrolls/' + panelScroll.value.id + '/panel/' + action.id, {
                    values: { ...panelValues }
                });
                if (res.data && res.data.panel) {
                    panelData.value = res.data.panel;
                    syncPanelValues(panelData.value);
                }
                if (res.data && res.data.success !== false) {
                    showToast(res.data.message || '操作成功', 'success');
                } else {
                    showToast((res.data && res.data.error) || '操作失败', 'error');
                }
                schedulePanelTimer();
            } catch (err) {
                showToast(err.response?.data?.error || '操作失败', 'error');
            } finally {
                panelBusy.value = false;
            }
        };

        const toggleScroll = async (scroll) => {
            const original = scroll.enabled;
            scroll.enabled = !original;
            toggling.value = scroll.id;
            try {
                const res = await api.post('/api/scrolls/' + scroll.id + '/toggle', { enabled: scroll.enabled });
                scroll.enabled = res.data.enabled;
                scroll.active = res.data.enabled;
                showToast((scroll.enabled ? '已启用' : '已禁用') + '卷轴「' + localize(scroll.name) + '」', 'success');
                fetchScrolls();
            } catch (err) {
                scroll.enabled = original;
                showToast(err.response?.data?.error || '切换状态失败', 'error');
            } finally {
                toggling.value = null;
            }
        };

        const hasConfigSchema = (scroll) => {
            if (!scroll || !scroll.configSchema) return false;
            if (Array.isArray(scroll.configSchema)) return scroll.configSchema.length > 0;
            return Object.keys(scroll.configSchema).length > 0;
        };

        const currentSchemaFields = computed(() => {
            if (!currentScroll.value || !currentScroll.value.configSchema) return [];
            const schema = currentScroll.value.configSchema;
            if (Array.isArray(schema)) return schema;
            return Object.entries(schema).map(([key, item]) => ({
                key,
                title: item.title || item.label || key,
                description: item.description || '',
                type: item.type || 'string',
                default: item.default,
                min: item.min,
                max: item.max,
                options: item.options || []
            }));
        });

        const openConfigModal = (scroll) => {
            currentScroll.value = scroll;
            Object.keys(configFormData).forEach(k => delete configFormData[k]);
            
            const schema = currentSchemaFields.value;
            const savedConfig = scroll.config || {};
            
            schema.forEach(field => {
                if (savedConfig[field.key] !== undefined) {
                    configFormData[field.key] = savedConfig[field.key];
                } else if (field.default !== undefined) {
                    configFormData[field.key] = field.default;
                } else {
                    configFormData[field.key] = field.type === 'boolean' ? false : (field.type === 'number' ? 0 : '');
                }
            });

            showConfigModal.value = true;
        };

        const saveScrollConfig = async () => {
            if (!currentScroll.value) return;
            savingConfig.value = true;
            try {
                const res = await api.post('/api/scrolls/' + currentScroll.value.id + '/config', {
                    config: { ...configFormData }
                });
                currentScroll.value.config = res.data.config;
                showToast('配置保存成功并已即时热生效！', 'success');
                showConfigModal.value = false;
            } catch (err) {
                showToast(err.response?.data?.error || '保存配置失败', 'error');
            } finally {
                savingConfig.value = false;
            }
        };

        const exportScroll = (scroll) => {
            window.open('/api/scrolls/' + scroll.id + '/export', '_blank');
        };

        const askUninstall = (scroll) => {
            scrollToUninstall.value = scroll;
            showUninstallConfirm.value = true;
        };

        const confirmUninstall = async () => {
            if (!scrollToUninstall.value) return;
            try {
                await api.post('/api/scrolls/' + scrollToUninstall.value.id + '/delete');
                showToast('卷轴「' + localize(scrollToUninstall.value.name) + '」已删除', 'success');
                showUninstallConfirm.value = false;
                scrollToUninstall.value = null;
                await fetchScrolls();
            } catch (err) {
                showToast(err.response?.data?.error || '删除卷轴失败', 'error');
            }
        };

        const openInstallModal = () => {
            hasFile.value = false;
            analysisResult.value = null;
            if (installFileInput.value) installFileInput.value.value = '';
            showInstallModal.value = true;
        };

        const resetAndCloseInstallModal = () => {
            showInstallModal.value = false;
            hasFile.value = false;
            analysisResult.value = null;
            if (installFileInput.value) installFileInput.value.value = '';
        };

        const closeInstallModal = () => {
            if (installing.value || analyzing.value) return;
            resetAndCloseInstallModal();
        };

        const handleFileChange = (e) => {
            hasFile.value = !!e.target.files[0];
        };

        const acceptDisclaimer = () => {
            disclaimerAccepted.value = true;
            try { localStorage.setItem('scroll_disclaimer_accepted', 'true'); } catch (_) {}
        };

        const reselectFile = () => {
            analysisResult.value = null;
            hasFile.value = false;
            if (installFileInput.value) installFileInput.value.value = '';
        };

        const startUpload = async () => {
            const file = installFileInput.value?.files[0];
            if (!file) return;

            analyzing.value = true;
            const formData = new FormData();
            formData.append('scroll', file);

            try {
                const res = await api.post('/api/scrolls/upload', formData, {
                    headers: { 'Content-Type': 'multipart/form-data' }
                });
                if (res.data.analysis) {
                    analysisResult.value = res.data.analysis;
                } else {
                    showToast(res.data.error || '解析卷轴失败', 'error');
                }
            } catch (err) {
                showToast(err.response?.data?.error || '上传解析失败', 'error');
            } finally {
                analyzing.value = false;
            }
        };

        const confirmInstall = async () => {
            if (!analysisResult.value) return;
            installing.value = true;
            try {
                const res = await api.post('/api/scrolls/install-confirm', {
                    tempDir: analysisResult.value.tempDir,
                    scrollId: analysisResult.value.scrollId
                });
                const scrollName = localize(analysisResult.value.manifest?.name) || analysisResult.value.scrollId;
                showToast(`卷轴「${scrollName}」安装成功！`, 'success');
                resetAndCloseInstallModal();
                await fetchScrolls();
            } catch (err) {
                showToast(err.response?.data?.error || '安装部署失败', 'error');
            } finally {
                installing.value = false;
            }
        };

        const currentInstanceName = computed(() => {
            const inst = store.instanceList?.find(i => i.id === store.currentInstanceId);
            return inst ? inst.name : (store.currentInstanceId || '');
        });

        watch(() => store.currentInstanceId, (newId) => {
            if (newId) {
                fetchScrolls();
            }
        });

        onMounted(() => {
            fetchScrolls();
        });
        onUnmounted(() => {
            stopPanelTimer();
        });

        return {
            loading,
            scrolls,
            mobileToolbarOpen,
            toggling,
            // 通用卷轴操作面板
            showPanelModal,
            panelScroll,
            panelData,
            panelLoading,
            panelBusy,
            panelValues,
            panelValueClass,
            openScrollPanel,
            closePanelModal,
            loadScrollPanel,
            invokePanelAction,
            localize,
            formatVersion,
            compareVersions,
            getCategoryLabel,
            fetchScrolls,
            toggleScroll,
            hasConfigSchema,
            openConfigModal,
            showConfigModal,
            currentScroll,
            currentSchemaFields,
            configFormData,
            savingConfig,
            saveScrollConfig,
            exportScroll,
            askUninstall,
            showUninstallConfirm,
            scrollToUninstall,
            confirmUninstall,
            openInstallModal,
            closeInstallModal,
            showInstallModal,
            installFileInput,
            hasFile,
            installing,
            analyzing,
            disclaimerAccepted,
            disclaimerChecked,
            analysisResult,
            acceptDisclaimer,
            reselectFile,
            handleFileChange,
            startUpload,
            confirmInstall,
            currentInstanceName,
            // 卷轴系统设置
            showSysSettings,
            sysLoading,
            savingSettings,
            sysSettings,
            sysRuntime,
            feedbackOptions,
            sysLoaderWarning,
            feedbackStateText,
            feedbackStateColor,
            openSysSettings,
            closeSysSettings,
            saveSysSettings,
            store
        };
    }
};
