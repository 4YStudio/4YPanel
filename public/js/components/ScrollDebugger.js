import { ref, computed, onMounted, onUnmounted, watch } from '/js/vue.esm-browser.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { showToast } from '../utils.js';

export default {
    template: `
    <div class="h-100 d-flex flex-column overflow-hidden">
        <div class="page-header d-flex justify-content-between align-items-center flex-shrink-0 flex-wrap gap-2">
            <div class="d-flex align-items-center">
                <button @click="store.view = 'instance-manager'" class="btn-back me-3" :title="'返回实例列表'">
                    <i class="fa-solid fa-chevron-left"></i>
                </button>
                <div>
                    <h3 class="fw-black m-0 tracking-tight">
                        <i class="fa-solid fa-bug me-2 text-primary"></i>卷轴调试台
                    </h3>
                    <div class="small text-muted d-none d-md-block">DevTools 风格卷轴运行监控：网络请求 · 定时器 · 文件操作 · 内部时间线 · 控制台 · 风险扫描 · 事件/API 遥测</div>
                </div>
            </div>
            <div class="d-flex align-items-center gap-2 flex-wrap">
                <span class="badge rounded-pill" style="background: rgba(139, 92, 246, 0.14); color: #8b5cf6; font-size: 0.7rem; font-weight: 600;">
                    <i class="fa-solid fa-cube me-1"></i>{{ currentInstanceName }}
                </span>
                <div class="form-check form-switch m-0 small d-flex align-items-center gap-1">
                    <input class="form-check-input cursor-pointer" type="checkbox" id="debugAutoRefresh" v-model="autoRefresh">
                    <label class="form-check-label text-muted" for="debugAutoRefresh" style="font-size:0.72rem;">自动刷新(2s)</label>
                </div>
                <button class="btn btn-sm btn-outline-secondary rounded-pill px-3" @click="fetchState(true)" :disabled="loading">
                    <i class="fa-solid fa-rotate me-1" :class="{'fa-spin': loading}"></i>刷新
                </button>
                <button class="btn btn-sm btn-outline-danger rounded-pill px-3" @click="clearTelemetry" :disabled="busy">
                    <i class="fa-solid fa-broom me-1"></i>清空遥测
                </button>
            </div>
        </div>

        <div class="flex-grow-1 overflow-auto custom-scrollbar p-2 p-md-3">
            <div v-if="loading && !state" class="d-flex flex-column align-items-center justify-content-center py-5 text-muted">
                <div class="spinner-border text-primary" role="status"></div>
                <div class="mt-2 small">正在读取调试状态...</div>
            </div>

            <template v-else-if="state">
                <!-- 兼容层状态 -->
                <div class="row g-2 g-md-3 mb-3">
                    <div class="col-12 col-lg-7">
                        <div class="card border-0 shadow-sm rounded-4 h-100" style="background: var(--c-surface);">
                            <div class="card-body p-3">
                                <div class="d-flex align-items-center justify-content-between mb-2 flex-wrap gap-2">
                                    <h6 class="fw-bold mb-0 small"><i class="fa-solid fa-plug-circle-bolt me-2 text-primary"></i>卷轴兼容层状态</h6>
                                    <span class="badge rounded-pill" :style="{ background: bridge.native ? 'rgba(34,197,94,.15)' : 'rgba(245,158,11,.15)', color: bridge.native ? '#22c55e' : '#f59e0b', fontSize: '0.68rem' }">
                                        {{ bridge.native ? '原生模式 (MSMP)' : '降级模式' }}
                                    </span>
                                </div>
                                <div class="row g-2 small">
                                    <div class="col-6 col-md-3">
                                        <div class="p-2 rounded-3" style="background: rgba(139,92,246,.06);">
                                            <div class="text-muted" style="font-size:0.68rem;">MSMP</div>
                                            <div class="fw-semibold" :class="bridge.smp.connected ? 'text-success' : 'text-muted'" style="font-size:0.78rem;">
                                                {{ bridge.smp.connected ? ('已连接 · ' + (bridge.smp.protocolVersion || '协议未知')) : '未连接' }}
                                            </div>
                                        </div>
                                    </div>
                                    <div class="col-6 col-md-3">
                                        <div class="p-2 rounded-3" style="background: rgba(139,92,246,.06);">
                                            <div class="text-muted" style="font-size:0.68rem;">RCON</div>
                                            <div class="fw-semibold" :class="bridge.rcon.connected ? 'text-success' : 'text-muted'" style="font-size:0.78rem;">
                                                {{ bridge.rcon.connected ? ('已连接 :' + bridge.rcon.port) : '未连接' }}
                                            </div>
                                        </div>
                                    </div>
                                    <div class="col-6 col-md-3">
                                        <div class="p-2 rounded-3" style="background: rgba(139,92,246,.06);">
                                            <div class="text-muted" style="font-size:0.68rem;">数据包采样器</div>
                                            <div class="fw-semibold" :class="bridge.sampler && bridge.sampler.deployed ? 'text-success' : 'text-muted'" style="font-size:0.78rem;">
                                                {{ bridge.sampler && bridge.sampler.deployed ? ('已部署 · ' + bridge.sampler.tickInterval + ' tick') : '未部署' }}
                                            </div>
                                        </div>
                                    </div>
                                    <div class="col-6 col-md-3">
                                        <div class="p-2 rounded-3" style="background: rgba(139,92,246,.06);">
                                            <div class="text-muted" style="font-size:0.68rem;">扩展通道</div>
                                            <div class="fw-semibold" :class="bridge.extension && bridge.extension.connected ? 'text-success' : 'text-muted'" style="font-size:0.78rem;">
                                                {{ bridge.extension && bridge.extension.connected ? ('已连接' + (bridge.extension.commandChannel ? ' · 命令通道' : '')) : '未检测到' }}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                                <div v-if="bridgeErrors.length" class="mt-2 small text-danger">
                                    <i class="fa-solid fa-triangle-exclamation me-1"></i>{{ bridgeErrors.join('；') }}
                                </div>
                                <div class="mt-2">
                                    <div class="text-muted mb-1" style="font-size:0.68rem;">当前可用能力（{{ capabilities.length }}）</div>
                                    <div class="d-flex flex-wrap gap-1" style="max-height: 84px; overflow:auto;">
                                        <span v-for="cap in capabilities" :key="cap" class="badge rounded-pill"
                                              :title="'支持层: ' + ((capabilityLayers[cap] || []).join(', ') || '未知')"
                                              style="font-size:0.62rem; font-weight:500; background: rgba(139,92,246,.1); color: #8b5cf6;">
                                            {{ cap }}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="col-12 col-lg-5">
                        <div class="card border-0 shadow-sm rounded-4 h-100" style="background: var(--c-surface);">
                            <div class="card-body p-3">
                                <h6 class="fw-bold mb-2 small"><i class="fa-solid fa-flask me-2 text-primary"></i>调试注入（作用于当前实例真实运行的卷轴）</h6>
                                <div class="row g-2">
                                    <div class="col-12 col-md-6">
                                        <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">事件类型</label>
                                        <select class="form-select form-select-sm" v-model="eventForm.event" style="font-size:0.76rem;">
                                            <option v-for="ev in eventOptions" :key="ev" :value="ev">{{ ev }}</option>
                                        </select>
                                    </div>
                                    <div class="col-12 col-md-6" v-if="eventForm.event.startsWith('player.')">
                                        <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">玩家名</label>
                                        <input class="form-control form-control-sm" v-model="eventForm.player" placeholder="DebugPlayer" style="font-size:0.76rem;">
                                    </div>
                                    <div class="col-12" v-if="eventForm.event === 'player.chat'">
                                        <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">聊天内容</label>
                                        <input class="form-control form-control-sm" v-model="eventForm.message" placeholder="hello world" style="font-size:0.76rem;">
                                    </div>
                                    <div class="col-12" v-if="eventForm.event === 'player.death'">
                                        <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">死亡消息 / 原因</label>
                                        <input class="form-control form-control-sm" v-model="eventForm.message" placeholder="Steve fell from a high place" style="font-size:0.76rem;">
                                    </div>
                                    <div class="col-12" v-if="eventForm.event === 'player.advancement'">
                                        <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">进度名</label>
                                        <input class="form-control form-control-sm" v-model="eventForm.advancement" placeholder="Stone Age" style="font-size:0.76rem;">
                                    </div>
                                    <template v-if="eventForm.event === 'world.explosion'">
                                        <div class="col-6">
                                            <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">来源</label>
                                            <select class="form-select form-select-sm" v-model="eventForm.source" style="font-size:0.76rem;">
                                                <option value="debug">debug</option>
                                                <option value="tnt">tnt</option>
                                                <option value="creeper">creeper</option>
                                                <option value="wither">wither</option>
                                            </select>
                                        </div>
                                        <div class="col-6">
                                            <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">消息</label>
                                            <input class="form-control form-control-sm" v-model="eventForm.message" placeholder="Explosion" style="font-size:0.76rem;">
                                        </div>
                                    </template>
                                    <template v-if="eventForm.event === 'world.time'">
                                        <div class="col-6">
                                            <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">时间 tick</label>
                                            <input type="number" class="form-control form-control-sm" v-model.number="eventForm.time" style="font-size:0.76rem;">
                                        </div>
                                        <div class="col-6">
                                            <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">天数(可选)</label>
                                            <input type="number" class="form-control form-control-sm" v-model.number="eventForm.day" style="font-size:0.76rem;">
                                        </div>
                                    </template>
                                    <div class="col-12" v-if="eventForm.event === 'world.weather'">
                                        <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">天气</label>
                                        <select class="form-select form-select-sm" v-model="eventForm.weather" style="font-size:0.76rem;">
                                            <option value="clear">clear</option>
                                            <option value="rain">rain</option>
                                            <option value="thunder">thunder</option>
                                        </select>
                                    </div>
                                    <template v-if="eventForm.event === 'world.upgrade'">
                                        <div class="col-6">
                                            <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">阶段</label>
                                            <select class="form-select form-select-sm" v-model="eventForm.phase" style="font-size:0.76rem;">
                                                <option value="started">started</option>
                                                <option value="progress">progress</option>
                                                <option value="finished">finished</option>
                                                <option value="failed">failed</option>
                                            </select>
                                        </div>
                                        <div class="col-6">
                                            <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">进度(0-1)</label>
                                            <input type="number" step="0.1" min="0" max="1" class="form-control form-control-sm" v-model.number="eventForm.progress" style="font-size:0.76rem;">
                                        </div>
                                    </template>
                                    <template v-if="eventForm.event === 'server.management'">
                                        <div class="col-6">
                                            <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">名单组</label>
                                            <select class="form-select form-select-sm" v-model="eventForm.group" style="font-size:0.76rem;">
                                                <option value="allowlist">allowlist</option>
                                                <option value="operators">operators</option>
                                                <option value="bans">bans</option>
                                                <option value="ip_bans">ip_bans</option>
                                            </select>
                                        </div>
                                        <div class="col-6">
                                            <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">动作</label>
                                            <select class="form-select form-select-sm" v-model="eventForm.action" style="font-size:0.76rem;">
                                                <option value="added">added</option>
                                                <option value="removed">removed</option>
                                            </select>
                                        </div>
                                    </template>
                                    <div class="col-12 d-flex gap-2">
                                        <button class="btn btn-sm btn-primary rounded-pill px-3 flex-grow-1" @click="emitEvent" :disabled="busy">
                                            <i class="fa-solid fa-bolt me-1"></i>注入事件
                                        </button>
                                    </div>
                                </div>
                                <hr class="my-2 opacity-25">
                                <div class="row g-2 align-items-end">
                                    <div class="col-4">
                                        <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">模拟玩家</label>
                                        <input class="form-control form-control-sm" v-model="chatForm.player" placeholder="DebugPlayer" style="font-size:0.76rem;">
                                    </div>
                                    <div class="col-8">
                                        <label class="form-label small text-muted mb-1" style="font-size:0.7rem;">聊天栏输入（如 !help / !stats）</label>
                                        <div class="input-group input-group-sm">
                                            <input class="form-control" v-model="chatForm.message" placeholder="!help" @keyup.enter="sendChat" style="font-size:0.76rem;">
                                            <button class="btn btn-outline-primary" @click="sendChat" :disabled="busy"><i class="fa-solid fa-paper-plane"></i></button>
                                        </div>
                                    </div>
                                </div>
                                <div class="small text-muted mt-2" style="font-size:0.68rem;">
                                    提示：注入事件/聊天会触发当前实例真实已启用卷轴的逻辑（可能对其执行指令或修改数据）；调试卷轴时请优先选择测试实例。
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 卷轴列表 + 选中详情 -->
                <div class="row g-2 g-md-3 mb-3">
                    <div class="col-12 col-lg-4">
                        <div class="card border-0 shadow-sm rounded-4 h-100" style="background: var(--c-surface);">
                            <div class="card-body p-3">
                                <div class="d-flex align-items-center justify-content-between mb-2">
                                    <h6 class="fw-bold mb-0 small"><i class="fa-solid fa-scroll me-2 text-primary"></i>已加载卷轴（{{ scrolls.length }}）</h6>
                                </div>
                                <div v-if="!scrolls.length" class="text-muted small py-3 text-center">当前实例没有已安装的卷轴</div>
                                <div v-for="s in scrolls" :key="s.id"
                                     class="p-2 mb-2 rounded-3 border cursor-pointer"
                                     :class="selectedScrollId === s.id ? 'border-primary' : ''"
                                     :style="{ background: selectedScrollId === s.id ? 'rgba(139,92,246,.08)' : 'rgba(139,92,246,.03)', cursor: 'pointer' }"
                                     @click="selectedScrollId = s.id">
                                    <div class="d-flex justify-content-between align-items-center gap-2">
                                        <div class="fw-semibold text-truncate" style="font-size:0.8rem;">{{ localizeName(s.name) || s.id }}</div>
                                        <div class="d-flex align-items-center gap-1 flex-shrink-0">
                                            <span class="badge rounded-pill" :style="statusBadgeStyle(s)" style="font-size:0.6rem;">
                                                {{ s.compatible === false ? '不兼容' : (s.active ? '运行中' : (s.enabled ? '已启用' : '已停止')) }}
                                            </span>
                                        </div>
                                    </div>
                                    <div class="text-muted mt-1" style="font-size:0.66rem;">
                                        {{ s.id }} · v{{ s.version || '?' }} · api v{{ s.apiVersion || '?' }}
                                    </div>
                                    <div class="d-flex flex-wrap gap-1 mt-1" style="font-size:0.64rem;">
                                        <span class="badge rounded-pill" style="background: rgba(59,130,246,.12); color:#3b82f6; font-weight:500;">定时器 {{ s.timers }}</span>
                                        <span class="badge rounded-pill" style="background: rgba(16,185,129,.12); color:#10b981; font-weight:500;">监听 {{ s.listenerCount }}</span>
                                        <span class="badge rounded-pill" style="background: rgba(168,85,247,.12); color:#a855f7; font-weight:500;">命令 {{ s.registeredCommands.length }}</span>
                                        <span class="badge rounded-pill" style="background: rgba(245,158,11,.12); color:#f59e0b; font-weight:500;">API {{ apiCallCount(s) }}</span>
                                        <span v-if="scrollErrors(s).length" class="badge rounded-pill" style="background: rgba(239,68,68,.12); color:#ef4444; font-weight:500;">错误 {{ scrollErrors(s).length }}</span>
                                        <span v-if="scrollNetworkCount(s)" class="badge rounded-pill" style="background: rgba(14,165,233,.12); color:#0ea5e9; font-weight:500;">网络 {{ scrollNetworkCount(s) }}</span>
                                        <span v-if="scrollFileCount(s)" class="badge rounded-pill" style="background: rgba(20,184,166,.12); color:#14b8a6; font-weight:500;">文件 {{ scrollFileCount(s) }}</span>
                                        <span v-if="(s.riskWarnings || []).length" class="badge rounded-pill" style="background: rgba(239,68,68,.12); color:#ef4444; font-weight:500;">风险 {{ s.riskWarnings.length }}</span>
                                    </div>
                                    <div v-if="s.requiresMissing && s.requiresMissing.length" class="text-danger mt-1" style="font-size:0.64rem;">
                                        <i class="fa-solid fa-circle-exclamation me-1"></i>缺少必需能力: {{ s.requiresMissing.join(', ') }}
                                    </div>
                                    <div v-if="s.error" class="text-danger mt-1 text-truncate" style="font-size:0.64rem;" :title="s.error">{{ s.error }}</div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="col-12 col-lg-8">
                        <div class="card border-0 shadow-sm rounded-4 h-100" style="background: var(--c-surface);">
                            <div class="card-body p-3">
                                <template v-if="selectedScroll">
                                    <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
                                        <h6 class="fw-bold mb-0 small"><i class="fa-solid fa-microscope me-2 text-primary"></i>卷轴详情：{{ localizeName(selectedScroll.name) || selectedScroll.id }}</h6>
                                        <div class="small text-muted" style="font-size:0.68rem;">api v{{ selectedScroll.apiVersion }} · 影响 {{ selectedScroll.listenerCount }} 个监听 / {{ selectedScroll.timers }} 个定时器</div>
                                    </div>
                                    <div class="row g-2 small mb-2">
                                        <div class="col-12 col-md-6">
                                            <div class="p-2 rounded-3 h-100" style="background: rgba(139,92,246,.05);">
                                                <div class="text-muted mb-1" style="font-size:0.68rem;">requires（必需能力）</div>
                                                <div class="d-flex flex-wrap gap-1">
                                                    <span v-if="!(selectedScroll.requires || []).length" class="text-muted" style="font-size:0.68rem;">无</span>
                                                    <span v-for="cap in selectedScroll.requires" :key="'req-' + cap" class="badge rounded-pill"
                                                          :style="capBadgeStyle(cap, selectedScroll.requiresMissing && selectedScroll.requiresMissing.includes(cap))"
                                                          style="font-size:0.62rem; font-weight:500;">{{ cap }}</span>
                                                </div>
                                            </div>
                                        </div>
                                        <div class="col-12 col-md-6">
                                            <div class="p-2 rounded-3 h-100" style="background: rgba(139,92,246,.05);">
                                                <div class="text-muted mb-1" style="font-size:0.68rem;">optional（可选能力，缺失自动降级）</div>
                                                <div class="d-flex flex-wrap gap-1">
                                                    <span v-if="!(selectedScroll.optional || []).length" class="text-muted" style="font-size:0.68rem;">无</span>
                                                    <span v-for="cap in selectedScroll.optional" :key="'opt-' + cap" class="badge rounded-pill"
                                                          :style="capBadgeStyle(cap, selectedScroll.optionalMissing && selectedScroll.optionalMissing.includes(cap), true)"
                                                          style="font-size:0.62rem; font-weight:500;">{{ cap }}</span>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="row g-2 small mb-2">
                                        <div class="col-6 col-md-3">
                                            <div class="p-2 rounded-3 text-center" style="background: rgba(59,130,246,.06);">
                                                <div class="text-muted" style="font-size:0.64rem;">语义监听</div>
                                                <div class="fw-bold">{{ selectedScroll.listenerCount }}</div>
                                            </div>
                                        </div>
                                        <div class="col-6 col-md-3">
                                            <div class="p-2 rounded-3 text-center" style="background: rgba(16,185,129,.06);">
                                                <div class="text-muted" style="font-size:0.64rem;">API 调用总数</div>
                                                <div class="fw-bold">{{ apiCallCount(selectedScroll) }}</div>
                                            </div>
                                        </div>
                                        <div class="col-6 col-md-3">
                                            <div class="p-2 rounded-3 text-center" style="background: rgba(245,158,11,.06);">
                                                <div class="text-muted" style="font-size:0.64rem;">事件投递</div>
                                                <div class="fw-bold">{{ (selectedScroll.debug && selectedScroll.debug.listeners && selectedScroll.debug.listeners.total) || 0 }}</div>
                                            </div>
                                        </div>
                                        <div class="col-6 col-md-3">
                                            <div class="p-2 rounded-3 text-center" style="background: rgba(139,92,246,.06);">
                                                <div class="text-muted" style="font-size:0.64rem;">错误</div>
                                                <div class="fw-bold" :class="scrollErrors(selectedScroll).length ? 'text-danger' : ''">{{ (selectedScroll.debug && selectedScroll.debug.listeners && selectedScroll.debug.listeners.errors) || 0 }}</div>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="row g-2 small mb-2">
                                        <div class="col-6 col-md-3">
                                            <div class="p-2 rounded-3 text-center" style="background: rgba(14,165,233,.06);">
                                                <div class="text-muted" style="font-size:0.64rem;">网络请求</div>
                                                <div class="fw-bold">{{ scrollNetworkCount(selectedScroll) }}</div>
                                            </div>
                                        </div>
                                        <div class="col-6 col-md-3">
                                            <div class="p-2 rounded-3 text-center" style="background: rgba(20,184,166,.06);">
                                                <div class="text-muted" style="font-size:0.64rem;">文件操作</div>
                                                <div class="fw-bold">{{ scrollFileCount(selectedScroll) }}</div>
                                            </div>
                                        </div>
                                        <div class="col-6 col-md-3">
                                            <div class="p-2 rounded-3 text-center" style="background: rgba(245,158,11,.06);">
                                                <div class="text-muted" style="font-size:0.64rem;">活跃定时器</div>
                                                <div class="fw-bold">{{ scrollActiveTimers(selectedScroll) }}</div>
                                            </div>
                                        </div>
                                        <div class="col-6 col-md-3">
                                            <div class="p-2 rounded-3 text-center" style="background: rgba(168,85,247,.06);">
                                                <div class="text-muted" style="font-size:0.64rem;">内部操作</div>
                                                <div class="fw-bold">{{ scrollTimelineCount(selectedScroll) }}</div>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="mb-2" v-if="selectedPermissions.length">
                                        <div class="text-muted mb-1" style="font-size:0.68rem;">permissions（权限声明）</div>
                                        <div class="d-flex flex-wrap gap-1">
                                            <span v-for="p in selectedPermissions" :key="'perm-' + p" class="badge rounded-pill" style="font-size:0.62rem; font-weight:500; background: rgba(139,92,246,.12); color:#8b5cf6;">{{ p }}</span>
                                        </div>
                                    </div>
                                    <div v-if="riskWarnings.length" class="alert alert-warning border-0 rounded-3 small mb-2 py-2" style="font-size:0.68rem;">
                                        <div class="fw-semibold mb-1"><i class="fa-solid fa-triangle-exclamation me-1"></i>风险扫描（静态分析，仅供提示）</div>
                                        <div v-for="(w, wi) in riskWarnings" :key="'risk-' + wi" :class="w.severity === 'danger' ? 'text-danger' : ''">
                                            <span class="badge rounded-pill me-1" :style="w.severity === 'danger' ? 'background:rgba(239,68,68,.15);color:#ef4444;' : 'background:rgba(245,158,11,.15);color:#d97706;'" style="font-size:0.58rem;">{{ w.code }}</span>
                                            <span class="font-monospace">{{ w.file }}:{{ w.line }}</span> · {{ w.message }}
                                        </div>
                                    </div>
                                    <div class="row g-2">
                                        <div class="col-12 col-md-6">
                                            <div class="text-muted mb-1" style="font-size:0.68rem;">语义监听（事件）</div>
                                            <div v-if="!(selectedScroll.semanticListeners || []).length" class="text-muted" style="font-size:0.7rem;">未订阅语义事件</div>
                                            <div v-for="l in selectedScroll.semanticListeners" :key="l.event" class="d-flex justify-content-between py-1 border-bottom" style="font-size:0.7rem;">
                                                <span class="font-monospace">{{ l.event }}</span>
                                                <span class="text-muted">×{{ l.count }}</span>
                                            </div>
                                        </div>
                                        <div class="col-12 col-md-6">
                                            <div class="text-muted mb-1" style="font-size:0.68rem;">已注册聊天命令</div>
                                            <div v-if="!(selectedScroll.registeredCommands || []).length" class="text-muted" style="font-size:0.7rem;">未注册聊天命令</div>
                                            <div v-for="c in selectedScroll.registeredCommands" :key="c.command" class="d-flex justify-content-between py-1 border-bottom" style="font-size:0.7rem;">
                                                <span class="font-monospace">{{ c.command }}</span>
                                                <span class="text-muted text-truncate ms-2" style="max-width: 55%;" :title="c.description">{{ c.description }}</span>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="mt-2" v-if="selectedApiStats.length">
                                        <div class="text-muted mb-1" style="font-size:0.68rem;">API 调用统计（按方法）</div>
                                        <div class="table-responsive" style="max-height: 180px; overflow:auto;">
                                            <table class="table table-sm align-middle mb-0" style="font-size:0.68rem;">
                                                <thead>
                                                    <tr class="text-muted">
                                                        <th>方法</th><th class="text-end">次数</th><th class="text-end">错误</th><th class="text-end">平均耗时</th><th>最近错误</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    <tr v-for="row in selectedApiStats" :key="row.method">
                                                        <td class="font-monospace">{{ row.method }}</td>
                                                        <td class="text-end">{{ row.count }}</td>
                                                        <td class="text-end" :class="row.errors ? 'text-danger' : ''">{{ row.errors }}</td>
                                                        <td class="text-end">{{ row.avgMs }}ms</td>
                                                        <td class="text-truncate text-danger" style="max-width: 180px;" :title="row.lastError || ''">{{ row.lastError || '' }}</td>
                                                    </tr>
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>
                                    <div v-if="selectedScroll.lastError" class="alert alert-danger border-0 rounded-3 small mt-2 mb-0 py-2" style="font-size:0.72rem;">
                                        <i class="fa-solid fa-triangle-exclamation me-1"></i>最近错误（{{ selectedScroll.lastError.where }}）：{{ selectedScroll.lastError.message }}
                                    </div>
                                </template>
                                <div v-else class="text-muted small py-4 text-center">从左侧选择一个卷轴查看运行详情与 API 统计</div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 遥测流 -->
                <div class="card border-0 shadow-sm rounded-4" style="background: var(--c-surface);">
                    <div class="card-body p-3">
                        <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
                            <ul class="nav nav-pills nav-sm gap-1 flex-wrap" style="font-size:0.72rem;">
                                <li class="nav-item"><a class="nav-link py-1 px-2" :class="activeTab==='timeline'?'active':'text-muted'" href="#" @click.prevent="activeTab='timeline'">时间线 ({{ (debug.timeline || []).length }})</a></li>
                                <li class="nav-item"><a class="nav-link py-1 px-2" :class="activeTab==='network'?'active':'text-muted'" href="#" @click.prevent="activeTab='network'">网络 ({{ (debug.network || []).length }})</a></li>
                                <li class="nav-item"><a class="nav-link py-1 px-2" :class="activeTab==='timers'?'active':'text-muted'" href="#" @click.prevent="activeTab='timers'">定时器 ({{ (debug.timers || []).length }})</a></li>
                                <li class="nav-item"><a class="nav-link py-1 px-2" :class="activeTab==='files'?'active':'text-muted'" href="#" @click.prevent="activeTab='files'">文件 ({{ (debug.files || []).length }})</a></li>
                                <li class="nav-item"><a class="nav-link py-1 px-2" :class="activeTab==='console'?'active':'text-muted'" href="#" @click.prevent="activeTab='console'">卷轴日志 ({{ (debug.console || []).length }})</a></li>
                                <li class="nav-item"><a class="nav-link py-1 px-2" :class="activeTab==='events'?'active':'text-muted'" href="#" @click.prevent="activeTab='events'">事件 ({{ (debug.events || []).length }})</a></li>
                                <li class="nav-item"><a class="nav-link py-1 px-2" :class="activeTab==='api'?'active':'text-muted'" href="#" @click.prevent="activeTab='api'">API ({{ (debug.apiCalls || []).length }})</a></li>
                                <li class="nav-item"><a class="nav-link py-1 px-2" :class="activeTab==='commands'?'active':'text-muted'" href="#" @click.prevent="activeTab='commands'">指令 ({{ (debug.commands || []).length }})</a></li>
                                <li class="nav-item"><a class="nav-link py-1 px-2" :class="activeTab==='errors'?'active':'text-muted'" href="#" @click.prevent="activeTab='errors'">错误 ({{ (debug.errors || []).length }})</a></li>
                                <li class="nav-item"><a class="nav-link py-1 px-2" :class="activeTab==='logs'?'active':'text-muted'" href="#" @click.prevent="activeTab='logs'">实例日志 ({{ (logs || []).length }})</a></li>
                            </ul>
                            <div class="d-flex align-items-center gap-2 flex-wrap">
                                <div class="form-check form-switch m-0 small d-flex align-items-center gap-1" v-if="selectedScrollId">
                                    <input class="form-check-input cursor-pointer" type="checkbox" id="debugFilterScroll" v-model="filterScrollOnly">
                                    <label class="form-check-label text-muted" for="debugFilterScroll" style="font-size:0.68rem;">仅选中卷轴</label>
                                </div>
                                <span class="text-muted" style="font-size:0.68rem;">
                                    最近更新：{{ state.at ? fmtTime(state.at) : '-' }} · 遥测开始于 {{ fmtTime(debug.startedAt) }}
                                </span>
                            </div>
                        </div>

                        <div v-if="activeTab === 'timeline'" class="debug-stream">
                            <div v-if="!reversedTimeline.length" class="text-muted small py-3 text-center">暂无内部操作记录（定时器、网络请求、文件、存储写入会出现在这里）</div>
                            <div v-for="(e, idx) in reversedTimeline" :key="'tl-' + (e.at || idx) + '-' + idx" class="border-bottom">
                                <div class="py-1 d-flex align-items-center gap-2 flex-wrap" style="font-size:0.7rem; cursor:pointer;" @click="toggleDetail('tl-' + idx + '-' + e.at)">
                                    <span class="text-muted">{{ fmtTime(e.at) }}</span>
                                    <span class="badge rounded-pill" style="font-size:0.6rem; background: rgba(139,92,246,.12); color:#8b5cf6;">{{ e.scrollId || '?' }}</span>
                                    <span class="badge rounded-pill" :style="kindBadgeStyle(e.kind)" style="font-size:0.6rem;">{{ e.kind }}</span>
                                    <span class="font-monospace" :class="e.ok === false ? 'text-danger' : 'text-muted'">{{ e.action }}</span>
                                    <span class="text-truncate flex-grow-1" style="max-width: 46%;" :title="e.summary">{{ e.summary }}</span>
                                    <span v-if="e.durationMs != null" class="text-muted">{{ e.durationMs }}ms</span>
                                    <span v-if="e.ok === false" class="text-danger">✗</span>
                                    <i class="fa-solid" :class="isExpanded('tl-' + idx + '-' + e.at) ? 'fa-chevron-up' : 'fa-chevron-down'"></i>
                                </div>
                                <div v-if="isExpanded('tl-' + idx + '-' + e.at)" class="mb-2 p-2 rounded-3" style="background: rgba(139,92,246,.05); font-size:0.68rem;">
                                    <pre class="mb-0 p-2 rounded-2" style="background:var(--c-surface);white-space:pre-wrap;word-break:break-all;">{{ prettyJson(e.detail || e) }}</pre>
                                </div>
                            </div>
                        </div>

                        <div v-else-if="activeTab === 'network'" class="debug-stream">
                            <div v-if="!reversedNetwork.length" class="text-muted small py-3 text-center">暂无网络请求（scroll.http / scroll.files.download / upload 会在这里显示详情）</div>
                            <div v-for="e in reversedNetwork" :key="'net-' + e.id" class="border-bottom">
                                <div class="py-1 d-flex align-items-center gap-2 flex-wrap" style="font-size:0.7rem; cursor:pointer;" @click="toggleDetail('net-' + e.id)">
                                    <span class="text-muted">{{ fmtTime(e.at) }}</span>
                                    <span class="badge rounded-pill" style="font-size:0.6rem; background: rgba(139,92,246,.12); color:#8b5cf6;">{{ e.scrollId || '?' }}</span>
                                    <span class="badge rounded-pill" :style="kindBadgeStyle(e.kind)" style="font-size:0.6rem;">{{ e.kind }}</span>
                                    <span class="fw-semibold font-monospace">{{ e.method }}</span>
                                    <span :class="e.pending ? 'text-warning' : (e.ok ? 'text-success' : 'text-danger')">{{ e.pending ? 'PENDING' : (e.status !== null && e.status !== undefined ? e.status : 'ERR') }}</span>
                                    <span class="text-truncate flex-grow-1" style="max-width: 42%;" :title="e.url">{{ e.url }}</span>
                                    <span class="text-muted">{{ e.durationMs != null ? e.durationMs + 'ms' : '' }}</span>
                                    <span class="text-muted">{{ e.responseBytes != null ? fmtBytes(e.responseBytes) : (e.requestBytes ? '↑' + fmtBytes(e.requestBytes) : '') }}</span>
                                    <i class="fa-solid" :class="isExpanded('net-' + e.id) ? 'fa-chevron-up' : 'fa-chevron-down'"></i>
                                </div>
                                <div v-if="isExpanded('net-' + e.id)" class="mb-2 p-2 rounded-3" style="background: rgba(14,165,233,.05); font-size:0.68rem;">
                                    <div class="row g-2">
                                        <div class="col-md-6">
                                            <div class="text-muted mb-1">Request</div>
                                            <pre class="mb-0 p-2 rounded-2" style="background:var(--c-surface);white-space:pre-wrap;word-break:break-all;">{{ prettyJson({ method: e.method, url: e.url, kind: e.kind, timeoutMs: e.timeoutMs, headers: e.requestHeaders, body: e.requestPreview, bytes: e.requestBytes }) }}</pre>
                                        </div>
                                        <div class="col-md-6">
                                            <div class="text-muted mb-1">Response</div>
                                            <pre class="mb-0 p-2 rounded-2" style="background:var(--c-surface);white-space:pre-wrap;word-break:break-all;">{{ prettyJson({ status: e.status, statusText: e.statusText, durationMs: e.durationMs, headers: e.responseHeaders, body: e.responsePreview, bytes: e.responseBytes, error: e.error, filePath: e.filePath }) }}</pre>
                                        </div>
                                    </div>
                                    <div v-if="e.error" class="text-danger mt-1">✗ {{ e.error }}</div>
                                    <div v-if="e.stack" class="mt-1"><div class="text-muted">Call stack</div><pre class="mb-0 p-2 rounded-2 text-muted" style="background:var(--c-surface);white-space:pre-wrap;">{{ e.stack }}</pre></div>
                                </div>
                            </div>
                        </div>

                        <div v-else-if="activeTab === 'timers'" class="debug-stream">
                            <div v-if="!reversedTimers.length" class="text-muted small py-3 text-center">暂无定时器（scroll.schedule / scheduleOnce / scheduleCron / sleep 会被完整记录）</div>
                            <div v-for="t in reversedTimers" :key="'timer-' + t.id" class="border-bottom">
                                <div class="py-1 d-flex align-items-center gap-2 flex-wrap" style="font-size:0.7rem; cursor:pointer;" @click="toggleDetail('timer-' + t.id)">
                                    <span class="badge rounded-pill" style="font-size:0.6rem; background: rgba(139,92,246,.12); color:#8b5cf6;">{{ t.scrollId || '?' }}</span>
                                    <span class="badge rounded-pill" :style="kindBadgeStyle(t.type)" style="font-size:0.6rem;">{{ t.type }}</span>
                                    <span class="font-monospace">{{ t.name || t.id }}</span>
                                    <span class="text-muted">{{ timerScheduleText(t) }}</span>
                                    <span class="badge rounded-pill" :style="t.active ? 'background:rgba(34,197,94,.14);color:#16a34a;' : 'background:rgba(148,163,184,.18);color:#94a3b8;'" style="font-size:0.58rem;">{{ t.active ? (t.inFlight ? '运行中' : '等待中') : (t.cancelReason || '已结束') }}</span>
                                    <span class="text-muted ms-auto">运行 {{ t.runCount || 0 }} · 错误 {{ t.errorCount || 0 }}</span>
                                    <span v-if="t.lastDurationMs != null" class="text-muted">{{ t.lastDurationMs }}ms</span>
                                    <span v-if="t.lastError" class="text-danger text-truncate" style="max-width: 160px;" :title="t.lastError">✗ {{ t.lastError }}</span>
                                    <i class="fa-solid" :class="isExpanded('timer-' + t.id) ? 'fa-chevron-up' : 'fa-chevron-down'"></i>
                                </div>
                                <div v-if="isExpanded('timer-' + t.id)" class="mb-2 p-2 rounded-3" style="background: rgba(245,158,11,.05); font-size:0.68rem;">
                                    <pre class="mb-0 p-2 rounded-2" style="background:var(--c-surface);white-space:pre-wrap;word-break:break-all;">{{ prettyJson({ id: t.id, type: t.type, name: t.name, intervalMs: t.intervalMs, delayMs: t.delayMs, cron: t.cron, active: t.active, inFlight: t.inFlight, createdAt: t.createdAt, lastRunAt: t.lastRunAt, nextRunAt: t.nextRunAt, completedAt: t.completedAt, cancelledAt: t.cancelledAt, cancelReason: t.cancelReason, runCount: t.runCount, errorCount: t.errorCount, lastDurationMs: t.lastDurationMs, lastError: t.lastError }) }}</pre>
                                    <div v-if="t.stack" class="mt-1"><div class="text-muted">Created at</div><pre class="mb-0 p-2 rounded-2 text-muted" style="background:var(--c-surface);white-space:pre-wrap;">{{ t.stack }}</pre></div>
                                </div>
                            </div>
                        </div>

                        <div v-else-if="activeTab === 'files'" class="debug-stream">
                            <div v-if="!reversedFiles.length" class="text-muted small py-3 text-center">暂无文件操作（scroll.files 的读写/列表/下载/上传会在这里显示路径、字节数、耗时与错误）</div>
                            <div v-for="e in reversedFiles" :key="'file-' + e.id" class="border-bottom">
                                <div class="py-1 d-flex align-items-center gap-2 flex-wrap" style="font-size:0.7rem; cursor:pointer;" @click="toggleDetail('file-' + e.id)">
                                    <span class="text-muted">{{ fmtTime(e.at) }}</span>
                                    <span class="badge rounded-pill" style="font-size:0.6rem; background: rgba(139,92,246,.12); color:#8b5cf6;">{{ e.scrollId || '?' }}</span>
                                    <span class="badge rounded-pill" :style="kindBadgeStyle(e.op)" style="font-size:0.6rem;">{{ e.op }}</span>
                                    <span class="badge rounded-pill" style="font-size:0.58rem; background:rgba(148,163,184,.15);color:#64748b;">{{ e.root }}</span>
                                    <span class="font-monospace text-truncate flex-grow-1" style="max-width: 44%;" :title="e.path">{{ e.path }}</span>
                                    <span :class="e.pending ? 'text-warning' : (e.ok ? 'text-success' : 'text-danger')">{{ e.pending ? '…' : (e.ok ? 'OK' : 'ERR') }}</span>
                                    <span v-if="e.bytes != null" class="text-muted">{{ fmtBytes(e.bytes) }}</span>
                                    <span class="text-muted">{{ e.durationMs != null ? e.durationMs + 'ms' : '' }}</span>
                                    <i class="fa-solid" :class="isExpanded('file-' + e.id) ? 'fa-chevron-up' : 'fa-chevron-down'"></i>
                                </div>
                                <div v-if="isExpanded('file-' + e.id)" class="mb-2 p-2 rounded-3" style="background: rgba(20,184,166,.05); font-size:0.68rem;">
                                    <pre class="mb-0 p-2 rounded-2" style="background:var(--c-surface);white-space:pre-wrap;word-break:break-all;">{{ prettyJson({ id: e.id, op: e.op, root: e.root, path: e.path, ok: e.ok, bytes: e.bytes, durationMs: e.durationMs, error: e.error, detail: e.detail }) }}</pre>
                                    <div v-if="e.stack" class="mt-1"><div class="text-muted">Call stack</div><pre class="mb-0 p-2 rounded-2 text-muted" style="background:var(--c-surface);white-space:pre-wrap;">{{ e.stack }}</pre></div>
                                </div>
                            </div>
                        </div>

                        <div v-else-if="activeTab === 'console'" class="debug-stream">
                            <div v-if="!reversedConsole.length" class="text-muted small py-3 text-center">暂无卷轴日志（scroll.logger.info/warn/error 会在这里按卷轴展示）</div>
                            <div v-for="(c, idx) in reversedConsole" :key="'console-' + idx" class="py-1 border-bottom" style="font-size:0.7rem;">
                                <span class="text-muted me-2">{{ fmtTime(c.at) }}</span>
                                <span class="badge rounded-pill me-1" style="font-size:0.6rem; background: rgba(139,92,246,.12); color:#8b5cf6;">{{ c.scrollId || '?' }}</span>
                                <span class="badge rounded-pill me-1" :style="logLevelStyle(c.level)" style="font-size:0.58rem;">{{ c.level }}</span>
                                <span class="font-monospace" :class="c.level === 'error' ? 'text-danger' : (c.level === 'warn' ? 'text-warning' : 'text-muted')" style="white-space:pre-wrap;word-break:break-all;">{{ c.message }}</span>
                            </div>
                        </div>

                        <div v-else-if="activeTab === 'events'" class="debug-stream">
                            <div v-if="!reversedEvents.length" class="text-muted small py-3 text-center">暂无事件</div>
                            <div v-for="(ev, idx) in reversedEvents" :key="'ev-' + idx" class="py-1 border-bottom" style="font-size:0.7rem;">
                                <span class="text-muted me-2">{{ fmtTime(ev.at) }}</span>
                                <span class="badge rounded-pill me-1" style="font-size:0.62rem; background: rgba(139,92,246,.12); color:#8b5cf6;">{{ ev.event }}</span>
                                <span class="text-muted me-2">监听 {{ ev.listeners }}</span>
                                <span v-if="ev.suppressed" class="text-warning me-2">(被去重)</span>
                                <span class="font-monospace text-muted" style="word-break: break-all;">{{ summaryText(ev.summary) }}</span>
                            </div>
                        </div>

                        <div v-else-if="activeTab === 'api'" class="debug-stream">
                            <div v-if="!reversedApiCalls.length" class="text-muted small py-3 text-center">暂无 API 调用</div>
                            <div v-for="(c, idx) in reversedApiCalls" :key="'api-' + idx" class="py-1 border-bottom" style="font-size:0.7rem;">
                                <span class="text-muted me-2">{{ fmtTime(c.at) }}</span>
                                <span class="badge rounded-pill me-1" style="font-size:0.62rem; background: rgba(59,130,246,.12); color:#3b82f6;">{{ c.scrollId || '?' }}</span>
                                <span class="font-monospace" :class="c.ok ? 'text-success' : 'text-danger'">{{ c.method }}</span>
                                <span class="text-muted ms-1">({{ c.args }})</span>
                                <span v-if="!c.ok" class="text-danger ms-1">✗ {{ c.error }}</span>
                                <span v-else class="text-muted ms-1">→ {{ c.result }}</span>
                                <span class="text-muted ms-1">{{ c.ms }}ms</span>
                            </div>
                        </div>

                        <div v-else-if="activeTab === 'commands'" class="debug-stream">
                            <div v-if="!reversedCommands.length" class="text-muted small py-3 text-center">暂无指令记录</div>
                            <div v-for="(c, idx) in reversedCommands" :key="'cmd-' + idx" class="py-1 border-bottom" style="font-size:0.7rem;">
                                <span class="text-muted me-2">{{ fmtTime(c.at) }}</span>
                                <span class="badge rounded-pill me-1" style="font-size:0.62rem; background: rgba(245,158,11,.12); color:#f59e0b;">{{ c.via }}</span>
                                <span class="font-monospace" :class="c.ok ? '' : 'text-danger'">{{ c.command }}</span>
                                <span v-if="!c.ok" class="text-danger ms-1">✗ {{ c.error }}</span>
                                <span v-else-if="c.output" class="text-muted ms-1">→ {{ c.output }}</span>
                            </div>
                        </div>

                        <div v-else-if="activeTab === 'errors'" class="debug-stream">
                            <div v-if="!reversedErrors.length" class="text-muted small py-3 text-center">暂无处理器错误</div>
                            <div v-for="(e, idx) in reversedErrors" :key="'err-' + idx" class="py-1 border-bottom text-danger" style="font-size:0.7rem;">
                                <span class="text-muted me-2">{{ fmtTime(e.at) }}</span>
                                <span class="badge rounded-pill me-1" style="font-size:0.62rem; background: rgba(239,68,68,.12); color:#ef4444;">{{ e.scrollId || 'system' }}</span>
                                <span class="text-muted me-1">{{ e.event }}</span>
                                <span class="font-monospace">{{ e.message }}</span>
                            </div>
                        </div>

                        <div v-else class="debug-stream">
                            <div v-if="!(logs || []).length" class="text-muted small py-3 text-center">暂无日志</div>
                            <div v-for="(line, idx) in logs" :key="'log-' + idx" class="font-monospace text-muted py-0.5" style="font-size:0.68rem; white-space:pre-wrap; word-break:break-all;">{{ line }}</div>
                        </div>
                    </div>
                </div>
            </template>
            <div v-else class="text-muted text-center py-5">读取调试状态失败，请检查面板后端日志。</div>
        </div>
    </div>
    `,
    setup() {
        const loading = ref(false);
        const busy = ref(false);
        const autoRefresh = ref(true);
        const state = ref(null);
        const selectedScrollId = ref('');
        const activeTab = ref('timeline');
        const filterScrollOnly = ref(false);
        const expandedKey = ref('');
        let timer = null;

        const eventOptions = [
            'player.join', 'player.quit', 'player.chat', 'player.death', 'player.advancement',
            'server.start', 'server.stop', 'server.saved', 'server.saving', 'server.status',
            'server.management', 'world.explosion', 'world.time', 'world.weather',
            'world.gamerules.updated', 'world.upgrade'
        ];

        const eventForm = ref({
            event: 'player.join',
            player: 'DebugPlayer',
            message: '',
            reasonCode: '',
            advancement: 'Stone Age',
            source: 'debug',
            time: 1000,
            day: 0,
            weather: 'clear',
            phase: 'started',
            progress: 0.5,
            group: 'operators',
            action: 'added'
        });

        const chatForm = ref({ player: 'DebugPlayer', message: '!help' });

        const currentInstanceName = computed(() => {
            const inst = (store.instanceList || []).find(i => i.id === store.currentInstanceId);
            return inst ? inst.name : (store.currentInstanceId || 'default');
        });

        const bridge = computed(() => (state.value && state.value.bridge) || {
            native: false,
            smp: { connected: false, protocolVersion: null },
            rcon: { connected: false, port: null },
            sampler: { deployed: false, tickInterval: null },
            extension: { connected: false, commandChannel: false },
            capabilities: []
        });
        const bridgeErrors = computed(() => {
            const b = bridge.value || {};
            const out = [];
            if (b.smp && b.smp.lastError) out.push('MSMP: ' + b.smp.lastError);
            if (b.rcon && b.rcon.lastError) out.push('RCON: ' + b.rcon.lastError);
            return out;
        });
        const capabilities = computed(() => (state.value && state.value.capabilities) || []);
        const capabilityLayers = computed(() => (state.value && state.value.capabilityLayers) || {});
        const scrolls = computed(() => (state.value && state.value.scrolls) || []);
        const debug = computed(() => (state.value && state.value.debug) || {
            events: [], apiCalls: [], commands: [], errors: [], timers: [], network: [], files: [], timeline: [], console: [], startedAt: Date.now()
        });
        const logs = computed(() => (state.value && state.value.logs) || []);
        const selectedScroll = computed(() => scrolls.value.find(s => s.id === selectedScrollId.value) || null);
        const selectedPermissions = computed(() => (selectedScroll.value && selectedScroll.value.permissions) || []);
        const riskWarnings = computed(() => (selectedScroll.value && selectedScroll.value.riskWarnings) || []);

        const selectedApiStats = computed(() => {
            const api = (selectedScroll.value && selectedScroll.value.debug && selectedScroll.value.debug.api) || {};
            return Object.entries(api).map(([method, rec]) => ({
                method,
                count: rec.count || 0,
                errors: rec.errors || 0,
                avgMs: rec.count ? Math.round((Number(rec.totalMs) || 0) / rec.count * 10) / 10 : 0,
                lastError: rec.lastError || ''
            })).sort((a, b) => b.count - a.count);
        });

        const filterByScroll = (list) => {
            const arr = Array.isArray(list) ? list : [];
            if (!filterScrollOnly.value || !selectedScrollId.value) return arr;
            return arr.filter(e => !e || !e.scrollId || e.scrollId === selectedScrollId.value);
        };
        const reversedEvents = computed(() => filterByScroll(debug.value.events).slice().reverse());
        const reversedApiCalls = computed(() => filterByScroll(debug.value.apiCalls).slice().reverse().slice(0, 200));
        const reversedCommands = computed(() => (debug.value.commands || []).slice().reverse().slice(0, 200));
        const reversedErrors = computed(() => filterByScroll(debug.value.errors).slice().reverse().slice(0, 150));
        const reversedNetwork = computed(() => filterByScroll(debug.value.network).slice().reverse().slice(0, 150));
        const reversedFiles = computed(() => filterByScroll(debug.value.files).slice().reverse().slice(0, 200));
        const reversedTimers = computed(() => filterByScroll(debug.value.timers).slice().reverse().slice(0, 150));
        const reversedTimeline = computed(() => filterByScroll(debug.value.timeline).slice().reverse().slice(0, 250));
        const reversedConsole = computed(() => filterByScroll(debug.value.console).slice().reverse().slice(0, 200));

        const apiCallCount = (s) => {
            const api = (s && s.debug && s.debug.api) || {};
            return Object.values(api).reduce((sum, rec) => sum + (Number(rec && rec.count) || 0), 0);
        };
        const scrollErrors = (s) => {
            const errors = debug.value.errors || [];
            return errors.filter(e => e.scrollId === s.id);
        };
        const scrollNetworkCount = (s) => s ? (debug.value.network || []).filter(e => e.scrollId === s.id).length : 0;
        const scrollFileCount = (s) => s ? (debug.value.files || []).filter(e => e.scrollId === s.id).length : 0;
        const scrollActiveTimers = (s) => s ? (debug.value.timers || []).filter(t => t.scrollId === s.id && t.active).length : 0;
        const scrollTimelineCount = (s) => s ? (debug.value.timeline || []).filter(e => e.scrollId === s.id).length : 0;
        const localizeName = (name) => {
            if (!name) return '';
            if (typeof name === 'string') return name;
            return name[store.lang] || name.zh || name.en || Object.values(name)[0] || '';
        };
        const statusBadgeStyle = (s) => {
            if (s.compatible === false) return 'background: rgba(239,68,68,.15); color:#ef4444;';
            if (s.active) return 'background: rgba(34,197,94,.15); color:#22c55e;';
            return 'background: rgba(148,163,184,.18); color:#94a3b8;';
        };
        const capBadgeStyle = (cap, missing, optional = false) => {
            if (missing) return 'background: rgba(239,68,68,.14); color:#ef4444;';
            if (optional) return 'background: rgba(245,158,11,.14); color:#d97706;';
            return 'background: rgba(34,197,94,.14); color:#16a34a;';
        };
        const fmtTime = (ts) => {
            if (!ts) return '-';
            try {
                const d = new Date(ts);
                return d.toLocaleTimeString('zh-CN', { hour12: false });
            } catch (_) { return String(ts); }
        };
        const summaryText = (summary) => {
            if (!summary) return '';
            try { return JSON.stringify(summary); } catch (_) { return String(summary); }
        };
        const prettyJson = (value) => {
            try { return JSON.stringify(value, null, 2); } catch (_) { return String(value); }
        };
        const fmtBytes = (bytes) => {
            const n = Number(bytes) || 0;
            if (n < 1024) return n + ' B';
            if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
            return (n / 1024 / 1024).toFixed(2) + ' MB';
        };
        const toggleDetail = (key) => { expandedKey.value = expandedKey.value === key ? '' : key; };
        const isExpanded = (key) => expandedKey.value === key;
        const kindBadgeStyle = (kind) => {
            const k = String(kind || '').toLowerCase();
            if (['interval', 'once', 'cron', 'sleep'].includes(k)) return 'background:rgba(245,158,11,.14);color:#d97706;';
            if (['http', 'download', 'upload'].includes(k)) return 'background:rgba(14,165,233,.14);color:#0284c7;';
            if (['file', 'read', 'write', 'append', 'delete', 'exists', 'stat', 'list', 'mkdir', 'readPackage', 'readInstance'].includes(k)) return 'background:rgba(20,184,166,.14);color:#0d9488;';
            if (k === 'storage') return 'background:rgba(168,85,247,.14);color:#9333ea;';
            return 'background:rgba(148,163,184,.18);color:#64748b;';
        };
        const logLevelStyle = (level) => {
            if (level === 'error') return 'background:rgba(239,68,68,.14);color:#dc2626;';
            if (level === 'warn') return 'background:rgba(245,158,11,.14);color:#d97706;';
            return 'background:rgba(59,130,246,.14);color:#2563eb;';
        };
        const timerScheduleText = (t) => {
            if (!t) return '';
            if (t.type === 'cron') return 'cron: ' + (t.cron || '* * * * *');
            if (t.intervalMs != null) return 'every ' + t.intervalMs + 'ms';
            if (t.delayMs != null) return 'after ' + t.delayMs + 'ms';
            return '';
        };

        const applyState = (data) => {
            if (!data) return;
            state.value = data;
            if (!selectedScrollId.value || !(data.scrolls || []).some(s => s.id === selectedScrollId.value)) {
                selectedScrollId.value = (data.scrolls && data.scrolls.length) ? data.scrolls[0].id : '';
            }
        };

        const fetchState = async (notifyError = false) => {
            if (!store.currentInstanceId) return;
            loading.value = true;
            try {
                const res = await api.get('/api/scrolls/debug/state');
                applyState(res.data);
            } catch (err) {
                if (notifyError) showToast(err.response?.data?.error || '获取调试状态失败', 'danger');
            } finally {
                loading.value = false;
            }
        };

        const buildEventPayload = () => {
            const f = eventForm.value;
            const payload = {};
            if (f.event.startsWith('player.')) payload.player = f.player || 'DebugPlayer';
            if (f.event === 'player.chat') payload.message = f.message || '';
            if (f.event === 'player.death') { payload.message = f.message || ''; if (f.reasonCode) payload.reasonCode = f.reasonCode; }
            if (f.event === 'player.advancement') payload.advancement = f.advancement || '';
            if (f.event === 'world.explosion') { payload.source = f.source || 'debug'; payload.message = f.message || ''; }
            if (f.event === 'world.time') { payload.time = Number(f.time) || 0; if (f.day !== undefined && f.day !== null && f.day !== '') payload.day = Number(f.day); }
            if (f.event === 'world.weather') payload.weather = f.weather || 'clear';
            if (f.event === 'world.upgrade') { payload.phase = f.phase || 'started'; payload.progress = Number(f.progress); }
            if (f.event === 'server.management') { payload.group = f.group; payload.action = f.action; payload.entry = { name: f.player || 'DebugPlayer' }; }
            return payload;
        };

        const emitEvent = async () => {
            if (busy.value) return;
            busy.value = true;
            try {
                const res = await api.post('/api/scrolls/debug/emit', { event: eventForm.value.event, payload: buildEventPayload() });
                if (res.data && res.data.state) applyState(res.data.state);
                showToast('已注入事件: ' + eventForm.value.event, 'success');
            } catch (err) {
                showToast(err.response?.data?.error || '注入事件失败', 'danger');
            } finally { busy.value = false; }
        };

        const sendChat = async () => {
            if (busy.value) return;
            const message = String(chatForm.value.message || '').trim();
            if (!message) { showToast('请输入聊天内容', 'warning'); return; }
            busy.value = true;
            try {
                const res = await api.post('/api/scrolls/debug/chat', { player: chatForm.value.player || 'DebugPlayer', message });
                if (res.data && res.data.state) applyState(res.data.state);
                showToast('已模拟聊天输入: ' + message, 'success');
            } catch (err) {
                showToast(err.response?.data?.error || '模拟聊天失败', 'danger');
            } finally { busy.value = false; }
        };

        const clearTelemetry = async () => {
            if (busy.value) return;
            busy.value = true;
            try {
                const res = await api.post('/api/scrolls/debug/clear');
                if (res.data && res.data.state) applyState(res.data.state);
                showToast('已清空调试遥测', 'success');
            } catch (err) {
                showToast(err.response?.data?.error || '清空失败', 'danger');
            } finally { busy.value = false; }
        };

        const stopTimer = () => { if (timer) { clearInterval(timer); timer = null; } };
        const startTimer = () => {
            stopTimer();
            if (!autoRefresh.value) return;
            timer = setInterval(() => { if (store.view === 'scroll-debug' && !document.hidden) fetchState(false); }, 2000);
        };

        watch(autoRefresh, () => startTimer());

        onMounted(() => {
            fetchState(true);
            startTimer();
        });
        onUnmounted(() => stopTimer());

        return {
            store, loading, busy, autoRefresh, state, selectedScrollId, activeTab, filterScrollOnly, expandedKey,
            eventOptions, eventForm, chatForm,
            currentInstanceName, bridge, bridgeErrors, capabilities, capabilityLayers,
            scrolls, debug, logs, selectedScroll, selectedApiStats, selectedPermissions, riskWarnings,
            reversedEvents, reversedApiCalls, reversedCommands, reversedErrors,
            reversedNetwork, reversedFiles, reversedTimers, reversedTimeline, reversedConsole,
            apiCallCount, scrollErrors, scrollNetworkCount, scrollFileCount, scrollActiveTimers, scrollTimelineCount,
            localizeName, statusBadgeStyle, capBadgeStyle,
            fmtTime, summaryText, prettyJson, fmtBytes, toggleDetail, isExpanded, kindBadgeStyle, logLevelStyle, timerScheduleText,
            fetchState, emitEvent, sendChat, clearTelemetry
        };
    }
};
