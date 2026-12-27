import { ref, reactive, onMounted, watch, getCurrentInstance, computed } from '/js/vue.esm-browser.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { showToast, openModal } from '../utils.js';

const resizeImageTo64x64Png = (file) => {
    return new Promise((resolve, reject) => {
        const img = new Image();
        const objectUrl = URL.createObjectURL(file);
        
        img.onload = () => {
            URL.revokeObjectURL(objectUrl);
            const canvas = document.createElement('canvas');
            canvas.width = 64;
            canvas.height = 64;
            const ctx = canvas.getContext('2d');
            
            // Center crop logic
            let srcX = 0;
            let srcY = 0;
            let srcWidth = img.width;
            let srcHeight = img.height;
            
            if (img.width > img.height) {
                srcWidth = img.height;
                srcX = (img.width - img.height) / 2;
            } else if (img.height > img.width) {
                srcHeight = img.width;
                srcY = (img.height - img.width) / 2;
            }
            
            ctx.clearRect(0, 0, 64, 64);
            ctx.drawImage(img, srcX, srcY, srcWidth, srcHeight, 0, 0, 64, 64);
            
            canvas.toBlob((blob) => {
                if (blob) resolve(blob);
                else reject(new Error('Canvas toBlob failed'));
            }, 'image/png');
        };
        
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('Failed to load image'));
        };
        
        img.src = objectUrl;
    });
};

const PROPERTY_DESCRIPTIONS = {
    motd: { zh: '服务器列表中显示的描述文本，支持使用 § 或颜色代码。', en: 'Text shown in the server list. Supports § formatting codes.' },
    'server-port': { zh: '服务器监听的 TCP 端口，默认 25565。修改后需要重启服务器，并确保防火墙已放行。', en: 'TCP port the server listens on (default 25565). Requires restart and firewall access.' },
    'max-players': { zh: '服务器允许同时在线的最大玩家数量。', en: 'Maximum number of players allowed online at the same time.' },
    'online-mode': { zh: '是否验证正版账号。开启后仅允许通过 Mojang 验证的玩家加入；离线服请关闭。', en: 'Validate player accounts with Mojang. Disable only for offline-mode servers.' },
    'white-list': { zh: '是否启用白名单。启用后仅 whitelist.json 中的玩家可以加入。', en: 'Enable the whitelist. Only players in whitelist.json can join.' },
    'enable-rcon': { zh: '是否启用 RCON 远程控制台。开启后可使用 rcon.password 远程执行命令。', en: 'Enable the RCON remote console for executing commands remotely.' },
    'rcon.password': { zh: 'RCON 远程控制台密码。启用 RCON 时请设置强密码。', en: 'Password for the RCON remote console. Use a strong password when RCON is enabled.' },
    'rcon.port': { zh: 'RCON 监听的端口，默认 25575。', en: 'Port RCON listens on (default 25575).' },
    gamemode: { zh: '新玩家首次进入服务器时的默认游戏模式。', en: 'Default game mode for players joining the server for the first time.' },
    'force-gamemode': { zh: '玩家每次加入时是否强制重置为默认游戏模式。', en: 'Force players to be set to the default game mode on every join.' },
    difficulty: { zh: '世界难度：peaceful 和平、easy 简单、normal 普通、hard 困难。', en: 'World difficulty: peaceful, easy, normal, or hard.' },
    hardcore: { zh: '是否启用极限模式。死亡后玩家将无法自动复活（需根据服务端行为谨慎开启）。', en: 'Enable hardcore mode. Death handling depends on the server implementation.' },
    pvp: { zh: '是否允许玩家之间相互伤害。', en: 'Allow player-versus-player combat.' },
    'allow-flight': { zh: '是否允许处于飞行状态的玩家留在服务器中。通常用于模组服。', en: 'Allow players to stay on the server while flying. Usually needed for modded servers.' },
    'level-seed': { zh: '世界生成种子。留空则随机生成；仅在新世界创建时生效。', en: 'World generation seed. Leave empty for random; only used when creating a new world.' },
    'level-type': { zh: '世界生成类型，例如 minecraft:normal、flat、large_biomes 等。', en: 'World generation type, e.g. minecraft:normal, flat, large_biomes.' },
    'level-name': { zh: '世界存档文件夹名称，默认 world。修改后服务器将读取对应名称的世界目录。', en: 'World folder name (default world). The server reads the matching world directory.' },
    'generate-structures': { zh: '是否生成村庄、神庙等结构。', en: 'Generate structures such as villages and temples.' },
    'generator-settings': { zh: '自定义世界生成器参数，通常用于超平坦或自定义世界类型。', en: 'Custom generator settings, usually for superflat or custom world types.' },
    'allow-nether': { zh: '是否允许玩家通过传送门进入下界。', en: 'Allow players to travel to the Nether through portals.' },
    'spawn-monsters': { zh: '是否自然生成敌对怪物。', en: 'Spawn hostile monsters naturally.' },
    'spawn-animals': { zh: '是否自然生成动物。', en: 'Spawn animals naturally.' },
    'spawn-npcs': { zh: '是否生成村民等 NPC。', en: 'Spawn NPCs such as villagers.' },
    'spawn-protection': { zh: '出生点保护半径（方块）。0 表示关闭出生点保护。', en: 'Spawn protection radius in blocks. 0 disables spawn protection.' },
    'view-distance': { zh: '服务器向客户端发送的视距（区块数）。数值越大越吃性能与带宽。', en: 'View distance in chunks sent to clients. Higher values use more CPU and bandwidth.' },
    'simulation-distance': { zh: '服务器模拟实体和方块更新的距离（区块数）。', en: 'Simulation distance in chunks for entity and block updates.' },
    'max-tick-time': { zh: '单个 tick 最大耗时（毫秒）。超过该值服务器将判定为卡死并退出，-1 表示禁用。', en: 'Max tick time in milliseconds before the server watchdog stops it; -1 disables.' },
    'rate-limit': { zh: '单个玩家每秒允许发送的数据包数量限制，0 表示不限制。', en: 'Per-player packet rate limit; 0 disables the limit.' },
    'enable-query': { zh: '是否启用 GameSpy4 查询协议，用于外部工具查询服务器状态。', en: 'Enable the GameSpy4 query protocol for external server status tools.' },
    'query.port': { zh: 'Query 查询协议监听端口，默认 25565。', en: 'Port for the query protocol (default 25565).' },
    'enable-status': { zh: '是否在服务器列表中响应状态查询。', en: 'Respond to server-list status pings.' },
    'enable-legacy-status': { zh: '是否兼容旧版服务器列表 JSON 状态查询协议（26.x 新增，默认开启）。', en: 'Accept legacy JSON server-list status pings (added in 26.x, enabled by default).' },
    'allowed-connection-ids': { zh: '仅允许连接 ID 在此列表中的客户端/转发连接（留空表示不限制，26.x 新增）。', en: 'Only allow connections whose connection IDs are listed here (empty = no restriction; added in 26.x).' },
    'status-contact-details': { zh: '服务器状态查询中返回的联系信息（26.x 新增，可留空）。', en: 'Contact details returned in server status responses (added in 26.x; optional).' },
    'key-rotation-period-seconds': { zh: '管理服务/通信密钥轮换周期（秒），默认 60（26.x 新增）。', en: 'Key rotation period in seconds for the management service (default 60; added in 26.x).' },
    'enforce-secure-profile': { zh: '是否要求玩家使用 Mojang 安全聊天签名档案。', en: 'Require players to use Mojang secure chat profiles.' },
    'enforce-whitelist': { zh: '是否在每次玩家加入时强制检查白名单，即使服务器未开启 white-list。', en: 'Enforce the whitelist on join even if white-list is disabled.' },
    'entity-broadcast-range-percentage': { zh: '实体同步给客户端的广播范围百分比，默认 100。', en: 'Percentage of entity broadcast range sent to clients (default 100).' },
    'function-permission-level': { zh: '命令函数默认权限等级（1-4）。', en: 'Default permission level for command functions (1-4).' },
    'op-permission-level': { zh: '授予 OP 时的默认权限等级（1-4）。', en: 'Default permission level for operators (1-4).' },
    'player-idle-timeout': { zh: '玩家空闲多少分钟后被踢出，0 表示不踢出。', en: 'Minutes of idle time before kicking a player; 0 disables.' },
    'prevent-proxy-connections': { zh: '是否阻止通过代理/VPN 的连接，可能影响部分正版验证环境。', en: 'Prevent connections through proxies/VPNs; may affect some authenticated setups.' },
    'network-compression-threshold': { zh: '网络压缩阈值（字节）。数据包超过该大小时启用压缩，-1 表示禁用。', en: 'Packet size threshold in bytes for network compression; -1 disables.' },
    'max-world-size': { zh: '世界边界半径最大值（方块），用于限制世界生成范围。', en: 'Maximum world border radius in blocks for world generation.' },
    'sync-chunk-writes': { zh: '是否同步写入区块文件，数据更安全但可能降低磁盘性能。', en: 'Synchronize chunk writes for safety at the cost of disk performance.' },
    'use-native-transport': { zh: '是否启用 Linux 原生网络传输优化（epoll）。', en: 'Use native Linux network transport optimizations (epoll).' },
    'enable-jmx-monitoring': { zh: '是否启用 JMX 监控，用于外部性能监控工具采集指标。', en: 'Enable JMX monitoring for external performance tools.' },
    'broadcast-console-to-ops': { zh: '是否将控制台命令输出发送给在线 OP 玩家。', en: 'Broadcast console command output to online operators.' },
    'broadcast-rcon-to-ops': { zh: '是否将 RCON 命令输出发送给在线 OP 玩家。', en: 'Broadcast RCON command output to online operators.' },
    'require-resource-pack': { zh: '是否强制要求玩家使用服务器资源包，拒绝者将被踢出。', en: 'Require players to use the server resource pack or be kicked.' },
    'resource-pack': { zh: '服务器资源包的下载 URL，客户端进入服务器时会尝试下载。', en: 'Download URL of the server resource pack.' },
    'resource-pack-sha1': { zh: '资源包文件的 SHA1 校验值，用于验证下载完整性。', en: 'SHA1 checksum of the resource pack for download verification.' },
    'resource-pack-prompt': { zh: '资源包提示文本，显示在客户端资源包确认界面。', en: 'Prompt text shown in the client resource pack confirmation screen.' },
    'resource-pack-id': { zh: '资源包唯一标识符，用于客户端缓存识别。', en: 'Unique resource pack identifier for client caching.' },
    'server-ip': { zh: '服务器绑定的本地 IP 地址，留空表示监听所有网卡。', en: 'Local IP address to bind; leave empty to listen on all interfaces.' },
    'hide-online-players': { zh: '是否在服务器列表中隐藏在线玩家名单。', en: 'Hide the online player list from server-list pings.' },
    'initial-enabled-packs': { zh: '创建新世界时默认启用的数据包列表。', en: 'Data packs enabled by default when creating a new world.' },
    'initial-disabled-packs': { zh: '创建新世界时默认禁用的数据包列表。', en: 'Data packs disabled by default when creating a new world.' },
    'max-chained-neighbor-updates': { zh: '连锁方块更新最大数量，用于防止红石等造成无限递归更新。', en: 'Maximum chained neighbor updates to prevent runaway block updates.' },
    'log-ips': { zh: '是否在服务器日志中记录玩家 IP 地址。', en: 'Log player IP addresses in the server log.' },
    'region-file-compression': { zh: '区域文件压缩格式：deflate、lz4 或 none（26.x 支持 none）。修改只影响新保存的区块。', en: 'Region file compression: deflate, lz4 or none (26.x supports none). Affects newly saved chunks.' },
    'pause-when-empty-seconds': { zh: '无人在线多少秒后暂停服务器，0 表示不自动暂停。', en: 'Seconds without players before pausing the server; 0 disables.' },
    'accepts-transfers': { zh: '是否接受从其他服务器转移过来的玩家。', en: 'Accept players transferred from other servers.' },
    'enable-code-of-conduct': { zh: '是否启用行为准则提示/检查。', en: 'Enable code-of-conduct acknowledgement.' },
    'bug-report-link': { zh: '客户端崩溃报告界面显示的自定义反馈链接。', en: 'Custom bug report link shown in the client crash screen.' },
    'text-filtering-config': { zh: '文本过滤配置地址，用于聊天内容过滤服务。', en: 'Text filtering configuration endpoint for chat filtering.' },
    'text-filtering-version': { zh: '文本过滤配置版本号。', en: 'Text filtering configuration version.' },
    'management-server-enabled': { zh: '是否启用 26.x 新版管理服务（Management Server）。', en: 'Enable the 26.x Management Server.' },
    'management-server-host': { zh: '管理服务监听的主机地址。', en: 'Host address for the Management Server.' },
    'management-server-port': { zh: '管理服务监听端口。', en: 'Port for the Management Server.' },
    'management-server-secret': { zh: '管理服务认证密钥，请妥善保管。', en: 'Authentication secret for the Management Server.' },
    'management-server-allowed-origins': { zh: '允许访问管理服务的跨域来源列表。', en: 'Allowed origins for Management Server requests.' },
    'management-server-tls-enabled': { zh: '是否为管理服务启用 TLS/HTTPS。', en: 'Enable TLS/HTTPS for the Management Server.' },
    'management-server-tls-keystore': { zh: '管理服务 TLS 密钥库文件路径。', en: 'Path to the Management Server TLS keystore.' },
    'management-server-tls-keystore-password': { zh: '管理服务 TLS 密钥库密码。', en: 'Password for the Management Server TLS keystore.' },
    'status-heartbeat-interval': { zh: '状态心跳上报间隔（秒）。', en: 'Status heartbeat interval in seconds.' },
    'chat-spam-threshold-seconds': { zh: '聊天刷屏阈值（秒）：玩家连续发送聊天时，每条消息累计增加的冷却秒数，默认 10。26.2+ 新增属性。', en: 'Chat spam threshold in seconds: cooldown added per chat message; default 10. Added in 26.2+.' },
    'command-spam-threshold-seconds': { zh: '命令刷屏阈值（秒）：玩家连续执行命令时每条命令累计增加的冷却秒数，默认 10。26.2+ 新增属性。', en: 'Command spam threshold in seconds: cooldown added per command; default 10. Added in 26.2+.' },
    'debug': { zh: '是否启用调试日志输出。', en: 'Enable debug logging output.' },
    'enable-command-block': { zh: '是否允许使用命令方块。', en: 'Enable command blocks.' }
};

export default {
    template: `
    <div class="server-properties-view">
        <div class="page-header d-flex justify-content-between align-items-center">
            <h3 class="m-0 fw-bold">{{ $t('properties.title').split(' (')[0] }}</h3>
            <div class="btn-group" v-if="!notFound">
                <button class="btn btn-outline-secondary" @click="toggleEditMode">
                    <i class="fa-solid" :class="editMode==='gui'?'fa-code':'fa-sliders'"></i>
                    <span class="d-none d-md-inline ms-1">{{ editMode==='gui' ? $t('common.text_mode') : $t('common.gui_mode') }}</span>
                </button>
                <button class="btn btn-success" @click="saveConfig" :disabled="saving">
                    <span v-if="saving" class="spinner-border spinner-border-sm me-1"></span>
                    <i v-else class="fa-solid fa-save me-0 me-md-2"></i><span class="d-none d-md-inline">{{ $t('common.save') }}</span>
                </button>
            </div>
        </div>

        <div v-if="notFound" class="d-flex flex-column align-items-center justify-content-center py-5 text-muted">
            <i class="fa-solid fa-file-circle-exclamation fa-4x mb-3 opacity-25"></i>
            <h4>{{ $t('files.file_not_found', { name: 'server.properties' }) }}</h4>
            <div class="mt-4">
                <button class="btn btn-outline-danger px-4 rounded-pill fw-bold" @click="askReinstall">
                    <i class="fa-solid fa-trash-can me-2"></i>{{ $t('panel_settings.reinstall') }}
                </button>
            </div>
        </div>

        <template v-else>
            <div class="card mb-4 border-secondary-subtle server-icon-card">
                <div class="card-header bg-body-tertiary fw-bold">{{ $t('properties.server_icon') }}</div>
                <div class="card-body d-flex align-items-center gap-4">
                    <div class="position-relative">
                        <img v-show="hasCustomIcon" :src="iconUrl" class="rounded border" width="64" height="64" style="object-fit: cover;" @load="hasCustomIcon=true" @error="iconLoadError">
                        <div v-if="!hasCustomIcon" class="rounded border d-flex align-items-center justify-content-center bg-body-secondary text-muted" style="width: 64px; height: 64px;">
                            <img src="/logo.png" alt="Default" style="width: 32px; height: 32px; object-fit: contain; opacity: 0.5;">
                        </div>
                    </div>
                    <div>
                        <div class="mb-2 hint-box">{{ $t('properties.icon_tips') }}</div>
                        <div class="btn-group">
                            <button class="btn btn-sm btn-primary" @click="$refs.iconInput.click()">
                                <i class="fa-solid fa-upload me-md-1"></i><span class="d-none d-md-inline">{{ $t('common.upload') }}</span>
                            </button>
                            <button class="btn btn-sm btn-outline-danger" @click="deleteIcon" :disabled="!hasCustomIcon">
                                <i class="fa-solid fa-trash me-md-1"></i><span class="d-none d-md-inline">{{ $t('common.delete') }}</span>
                            </button>
                        </div>
                        <input type="file" ref="iconInput" class="d-none" accept="image/png" @change="uploadIcon">
                    </div>
                </div>
            </div>

            <div v-if="editMode === 'gui'" class="pb-4">
                <div class="mb-3 prop-filter-row d-flex justify-content-between align-items-center gap-2 flex-nowrap">
                    <div class="input-group input-group-sm flex-grow-1 prop-filter-input" style="min-width: 0;">
                        <span class="input-group-text bg-body-tertiary border-end-0"><i class="fa-solid fa-search text-muted"></i></span>
                        <input type="text" class="form-control border-start-0" :placeholder="$t('properties.filter')" v-model="filterText">
                    </div>
                    <div class="form-check form-switch m-0 flex-shrink-0 d-flex align-items-center gap-1 prop-advanced-toggle">
                        <input class="form-check-input" type="checkbox" id="advancedPropToggle" v-model="showAdvancedProperties" style="cursor: pointer;">
                        <label class="form-check-label small fw-bold text-muted text-nowrap" for="advancedPropToggle" style="cursor: pointer; user-select: none;">
                            <span class="d-none d-sm-inline">{{ $t('properties.show_advanced') || '显示高级参数 (Show Advanced)' }}</span>
                            <span class="d-inline d-sm-none">{{ store.lang === 'zh' ? '高级' : 'Expert' }}</span>
                        </label>
                    </div>
                </div>

                <div class="row g-3">
                    <div v-for="group in visibleGroups" :key="group.titleKey" class="col-lg-6">
                        <div class="card h-100 border-secondary-subtle shadow-sm">
                            <div class="card-header bg-body-tertiary fw-bold d-flex align-items-center">
                                {{ $t(group.titleKey) }}
                                <span class="badge bg-secondary ms-2">{{ group.items.length }}</span>
                            </div>
                            <div class="card-body prop-group-body">
                                <div v-for="prop in group.items" :key="prop.key" class="prop-row">
                                    <label class="prop-label small text-break" :title="prop.key">
                                        <span class="prop-label-text">{{ getLabel(prop.key) }}</span>
                                        <span class="prop-info d-none d-md-inline-flex" tabindex="0" :aria-label="getPropertyDescription(prop.key)">
                                            <i class="fa-solid fa-circle-info"></i>
                                            <span class="prop-info-tip" role="tooltip">
                                                <span class="prop-info-title">{{ getLabel(prop.key) }}</span>
                                                <code class="prop-info-key">{{ prop.key }}</code>
                                                <span class="prop-info-desc">{{ getPropertyDescription(prop.key) }}</span>
                                                <span class="prop-info-foot">{{ store.lang === 'zh' ? '修改后需重启服务器生效' : 'Restart server to apply changes' }}</span>
                                            </span>
                                        </span>
                                    </label>
                                    <div class="prop-control">
                                        <div v-if="prop.type === 'boolean'" class="form-check form-switch prop-switch">
                                            <input class="form-check-input" type="checkbox" v-model="formModel[prop.key]">
                                        </div>
                                        <CustomSelect v-else-if="prop.type === 'select'" v-model="formModel[prop.key]" :options="prop.options" size="sm" />
                                        <input v-else-if="prop.type === 'number'" type="number" class="form-control form-control-sm" v-model.number="formModel[prop.key]">
                                        <input v-else type="text" class="form-control form-control-sm" v-model="formModel[prop.key]">
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div v-else class="h-100">
                <div class="card h-100 shadow-sm">
                    <div class="card-header bg-body-tertiary small text-muted">mc_server/server.properties</div>
                    <textarea class="form-control border-0 rounded-0 h-100"
                        style="font-family: monospace; resize: none; min-height: 65vh;"
                        v-model="fileContent"
                        spellcheck="false"
                    ></textarea>
                </div>
            </div>
        </template>

        <div class="row g-4 mt-3">
            <div class="col-md-6">
                <div class="card h-100 border-info-subtle shadow-sm">
                    <div class="card-header bg-info-subtle text-info fw-bold py-2 px-3 small text-uppercase">
                        <i class="fa-solid fa-cube me-2"></i>{{ $t('properties.loader_version') }}
                        <span v-if="fabricChanging" class="spinner-border spinner-border-sm text-info ms-2" role="status"></span>
                    </div>
                    <div class="card-body p-3 d-flex flex-column">
                        <div class="d-flex align-items-center gap-3 mb-3 flex-grow-1">
                            <div class="flex-fill">
                                <div class="small text-muted mb-1">{{ $t('properties.current_mc') }}</div>
                                <div class="fw-bold">{{ currentVersion.mc === 'Unknown' ? $t('common.unknown') : currentVersion.mc }}</div>
                            </div>
                            <div class="flex-fill">
                                <div class="small text-muted mb-1">{{ $t('properties.current_loader') }}</div>
                                <div class="fw-bold">{{ currentVersion.loader === 'Unknown' ? $t('common.unknown') : currentVersion.loader }}</div>
                            </div>
                            <div class="flex-fill">
                                <div class="small text-muted mb-1">{{ $t('properties.server_core_type') || $t('properties.loader_type') }}</div>
                                <div class="fw-bold">{{ formatLoaderName(currentLoaderType) }}</div>
                            </div>
                        </div>
                        <button class="btn btn-outline-info w-100 rounded-pill fw-bold mt-auto" @click="openFabricModal" :disabled="fabricChanging">
                            <i class="fa-solid fa-arrows-rotate me-2"></i>{{ $t('properties.change_version') }}
                        </button>
                    </div>
                </div>
            </div>

            <div class="col-md-6">
                <div class="card h-100 border-danger-subtle">
                    <div class="card-header bg-danger-subtle text-danger fw-bold">
                        <i class="fa-solid fa-triangle-exclamation me-2"></i>{{ $t('common.danger_zone') }}
                    </div>
                    <div class="card-body d-flex flex-column justify-content-center">
                        <h5 class="card-title text-danger mb-2">{{ $t('panel_settings.reinstall') }}</h5>
                        <p class="card-text text-muted small mb-3">{{ $t('panel_settings.reinstall_confirm') }}</p>
                        <button class="btn btn-outline-danger w-100 mt-auto" @click="askReinstall">
                            <i class="fa-solid fa-trash-can me-2"></i>{{ $t('panel_settings.reinstall') }}
                        </button>
                    </div>
                </div>
            </div>
        </div>

        <div class="modal fade" :class="{ show: fabricModalVisible }" :style="{ display: fabricModalVisible ? 'block' : 'none' }" tabindex="-1" @click.self="closeFabricModal">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content border-0 shadow-lg" style="border-radius: 16px;">
                    <div class="modal-header border-0 pb-0">
                        <h5 class="modal-title fw-bold">
                            <i class="fa-solid fa-cube text-primary me-2"></i>{{ $t('properties.change_version') }}
                        </h5>
                        <button type="button" class="btn-close" @click="closeFabricModal"></button>
                    </div>
                    <div class="modal-body">
                        <div class="text-center mb-4">
                            <div class="d-inline-flex align-items-center gap-2 px-3 py-2 rounded-pill bg-body-tertiary small">
                                <span class="text-muted">{{ $t('properties.current_mc') }}:</span>
                                <span class="fw-bold">{{ currentVersion.mc === 'Unknown' ? $t('common.unknown') : currentVersion.mc }}</span>
                                <span class="text-muted mx-1">/</span>
                                <span class="text-muted">{{ $t('properties.current_loader') }}:</span>
                                <span class="fw-bold">{{ currentVersion.loader === 'Unknown' ? $t('common.unknown') : currentVersion.loader }}</span>
                            </div>
                        </div>

                        <div class="mb-3">
                            <label class="form-label fw-bold small">
                                <i class="fa-solid fa-layer-group me-1"></i>{{ $t('properties.server_core_type') || $t('properties.loader_type') }}
                            </label>
                            
                            <!-- 插件核心 -->
                            <div class="mb-2.5">
                                <div class="small text-muted fw-bold mb-1 d-flex align-items-center" style="font-size: 0.72rem;">
                                    <i class="fa-solid fa-puzzle-piece text-info me-1"></i>{{ $t('properties.core_category_plugins') }}
                                </div>
                                <div class="row g-2">
                                    <div class="col-6" v-for="lt in pluginLoaderTypes" :key="lt.value">
                                        <button type="button" class="btn w-100 py-1.5 fw-bold btn-sm text-start d-flex align-items-center justify-content-between"
                                            :class="modalLoaderType === lt.value ? 'btn-primary shadow-sm' : 'btn-outline-primary'"
                                            @click="selectModalLoaderType(lt.value)">
                                            <span><i :class="lt.icon" class="me-1.5"></i>{{ lt.label }}</span>
                                            <span v-if="modalLoaderType === lt.value" class="badge bg-white text-primary rounded-pill small py-0 px-1">✓</span>
                                        </button>
                                    </div>
                                </div>
                            </div>

                            <!-- 模组核心 -->
                            <div class="mb-2.5">
                                <div class="small text-muted fw-bold mb-1 d-flex align-items-center" style="font-size: 0.72rem;">
                                    <i class="fa-solid fa-microchip text-warning me-1"></i>{{ $t('properties.core_category_mods') }}
                                </div>
                                <div class="row g-2">
                                    <div class="col-4" v-for="lt in moddedLoaderTypes" :key="lt.value">
                                        <button type="button" class="btn w-100 py-1.5 fw-bold btn-sm text-start d-flex align-items-center justify-content-between"
                                            :class="modalLoaderType === lt.value ? 'btn-primary shadow-sm' : 'btn-outline-primary'"
                                            @click="selectModalLoaderType(lt.value)">
                                            <span><i :class="lt.icon" class="me-1.5"></i>{{ lt.label }}</span>
                                            <span v-if="modalLoaderType === lt.value" class="badge bg-white text-primary rounded-pill small py-0 px-1">✓</span>
                                        </button>
                                    </div>
                                </div>
                            </div>

                            <!-- 官方原版 -->
                            <div>
                                <div class="small text-muted fw-bold mb-1 d-flex align-items-center" style="font-size: 0.72rem;">
                                    <i class="fa-solid fa-cube text-success me-1"></i>{{ $t('properties.core_category_vanilla') }}
                                </div>
                                <div class="row g-2">
                                    <div class="col-12" v-for="lt in vanillaLoaderTypes" :key="lt.value">
                                        <button type="button" class="btn w-100 py-1.5 fw-bold btn-sm text-start d-flex align-items-center justify-content-between"
                                            :class="modalLoaderType === lt.value ? 'btn-success text-white shadow-sm' : 'btn-outline-success'"
                                            @click="selectModalLoaderType(lt.value)">
                                            <span><i :class="lt.icon" class="me-1.5"></i>{{ lt.label }}</span>
                                            <span v-if="modalLoaderType === lt.value" class="badge bg-white text-success rounded-pill small py-0 px-1">✓</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div class="mb-3">
                            <label class="form-label fw-bold small">
                                <i class="fa-solid fa-gamepad me-1"></i>{{ $t('properties.target_mc') }}
                                <span v-if="loadingMcVersions" class="spinner-border spinner-border-sm text-primary ms-1" role="status"></span>
                            </label>
                            <CustomSelect v-model="selectedMc" :options="mcVersions" :placeholder="loadingMcVersions ? $t('common.loading') : $t('properties.choose_mc')" :disabled="loadingMcVersions" searchable @change="handleMcChange" />
                        </div>

                        <!-- 当不是 Vanilla 时展示版本/构建选择 -->
                        <div class="mb-3" v-if="modalLoaderType !== 'vanilla'">
                            <label class="form-label fw-bold small">
                                <i class="fa-solid fa-gear me-1"></i>{{ isPluginLoader(modalLoaderType) ? ($t('properties.target_build') || '目标构建 (Build)') : $t('properties.target_loader') }}
                                <span v-if="loadingLoaderVersions" class="spinner-border spinner-border-sm text-primary ms-1" role="status"></span>
                            </label>
                            <CustomSelect v-model="selectedLoader" :options="loaderVersions" :placeholder="loadingLoaderVersions ? $t('common.loading') : (isPluginLoader(modalLoaderType) ? ($t('properties.choose_build') || '选择构建版本') : $t('properties.choose_loader'))" :disabled="loadingLoaderVersions || !selectedMc" searchable />
                        </div>

                        <!-- 当是 Vanilla 时的友好说明卡片 -->
                        <div v-else-if="selectedMc" class="alert alert-success-subtle border border-success-subtle small py-2 mb-3">
                            <i class="fa-solid fa-circle-check text-success me-1"></i>
                            {{ $t('properties.vanilla_note') }}
                        </div>

                        <div v-if="store.isRunning" class="alert alert-warning small py-2 mb-0">
                            <i class="fa-solid fa-triangle-exclamation me-1"></i>
                            {{ $t('properties.stop_server_first') }}
                        </div>
                        <div v-else-if="selectedMc && (selectedLoader || modalLoaderType === 'vanilla')" class="alert alert-info small py-2 mb-0">
                            <i class="fa-solid fa-circle-info me-1"></i>
                            {{ $t('properties.version_change_tips') }}
                        </div>
                    </div>
                    <div class="modal-footer border-0 pt-0">
                        <button type="button" class="btn btn-secondary rounded-pill px-4" @click="closeFabricModal">{{ $t('common.cancel') }}</button>
                        <button type="button" class="btn btn-primary rounded-pill px-4" @click="changeLoaderVersion"
                            :disabled="!selectedMc || (!selectedLoader && modalLoaderType !== 'vanilla') || fabricChanging || store.isRunning">
                            <span v-if="fabricChanging" class="spinner-border spinner-border-sm me-1" role="status"></span>
                            <i v-else class="fa-solid fa-download me-1"></i>{{ $t('properties.apply') }}
                        </button>
                    </div>
                </div>
            </div>
        </div>
        <div class="modal-backdrop fade" :class="{ show: fabricModalVisible }" v-if="fabricModalVisible"></div>

        <!-- 移动端悬浮球工具栏 -->
        <template v-if="!notFound">
            <div v-if="mobileToolbarOpen" class="mobile-fab-backdrop d-md-none" @click="mobileToolbarOpen = false"></div>
            <div class="mobile-action-panel d-md-none" :class="{ open: mobileToolbarOpen }">
                <div class="mobile-action-grid">
                    <button type="button" class="mobile-action-item" @click="toggleEditMode(); mobileToolbarOpen = false">
                        <i class="fa-solid" :class="editMode==='gui'?'fa-code':'fa-sliders'"></i>
                        {{ editMode==='gui' ? $t('common.text_mode') : $t('common.gui_mode') }}
                    </button>
                    <button type="button" class="mobile-action-item" :disabled="saving" @click="saveConfig(); mobileToolbarOpen = false">
                        <span v-if="saving" class="spinner-border spinner-border-sm"></span>
                        <i v-else class="fa-solid fa-save text-success"></i>{{ $t('common.save') }}
                    </button>
                </div>
            </div>
            <button type="button" class="mobile-action-fab d-md-none" :class="{ active: mobileToolbarOpen }" @click="mobileToolbarOpen = !mobileToolbarOpen" :aria-label="$t('common.actions')">
                <i class="fa-solid fa-sliders"></i>
            </button>
        </template>
    </div>
    `,
    setup() {
        const editMode = ref('gui');
        const fileContent = ref('');
        const notFound = ref(false);
        const formModel = reactive({});
        const filterText = ref('');
        const saving = ref(false);
        const mobileToolbarOpen = ref(false);
        const iconUrl = ref('/api/server/icon');
        const iconInput = ref(null);
        const hasCustomIcon = ref(false);

        const { proxy } = getCurrentInstance();
        const $t = proxy.$t;

        const currentVersion = reactive({ mc: 'Unknown', loader: 'Unknown' });
        const currentLoaderType = ref('fabric');
        const mcVersions = ref([]);
        const loaderVersions = ref([]);
        const selectedMc = ref('');
        const selectedLoader = ref('');
        const loadingMcVersions = ref(false);
        const loadingLoaderVersions = ref(false);
        const fabricChanging = ref(false);
        const fabricModalVisible = ref(false);
        const modalLoaderType = ref('fabric');

        const isPluginLoader = (type) => ['paper', 'purpur', 'spigot'].includes(type);
        const formatLoaderName = (lt) => {
            if (!lt) return 'Vanilla';
            if (lt === 'neoforge') return 'NeoForge';
            return lt.charAt(0).toUpperCase() + lt.slice(1);
        };

        const pluginLoaderTypes = [
            { value: 'paper', label: 'Paper (推荐)', icon: 'fa-solid fa-scroll' },
            { value: 'purpur', label: 'Purpur (高性能)', icon: 'fa-solid fa-bolt' }
        ];

        const moddedLoaderTypes = [
            { value: 'fabric', label: 'Fabric', icon: 'fa-solid fa-feather' },
            { value: 'forge', label: 'Forge', icon: 'fa-solid fa-hammer' },
            { value: 'neoforge', label: 'NeoForge', icon: 'fa-solid fa-fire' }
        ];

        const vanillaLoaderTypes = [
            { value: 'vanilla', label: 'Vanilla (官方原版)', icon: 'fa-solid fa-cube' }
        ];

        const selectModalLoaderType = (type) => {
            if (modalLoaderType.value === type) return;
            modalLoaderType.value = type;
            selectedMc.value = '';
            selectedLoader.value = (type === 'vanilla') ? 'standard' : '';
            loaderVersions.value = [];
            fetchMcVersions();
        };

        const rawProperties = ref([]);
        const rawGroups = ref([]);
        const rawSchema = ref({});

        const getPropertyDescription = (key) => {
            const lang = store.lang === 'en' ? 'en' : 'zh';
            const entry = PROPERTY_DESCRIPTIONS[key];
            if (entry) return typeof entry === 'string' ? entry : (entry[lang] || entry.zh || entry.en || '');
            const schema = rawSchema.value?.[key];
            if (lang === 'en') {
                return `Configuration entry "${key}" in server.properties${schema?.type ? ` (${schema.type})` : ''}.`;
            }
            return `server.properties 中的配置项 ${key}${schema?.type ? `（${schema.type}）` : ''}。`;
        };

        const getLabel = (key) => {
            // 先尝试使用 $t，如果返回的是键本身，则直接返回键
            const translated = $t('properties.labels.' + key);
            if (translated !== 'properties.labels.' + key) {
                return translated;
            }
            // 如果 $t 失败（可能是因为键包含点号），手动查找
            const lang = store.lang || 'zh';
            const manualLabels = {
                zh: {
                    'query.port': 'Query 端口',
                    'rcon.password': 'RCON 密码',
                    'rcon.port': 'RCON 端口'
                },
                en: {
                    'query.port': 'Query Port',
                    'rcon.password': 'RCON Password',
                    'rcon.port': 'RCON Port'
                }
            };
            return manualLabels[lang]?.[key] ?? key;
        };

        const showAdvancedProperties = ref(false);
        const BASIC_KEYS = new Set([
            'server-port', 'difficulty', 'gamemode', 'motd', 'max-players',
            'pvp', 'level-name', 'online-mode', 'white-list', 'view-distance',
            'simulation-distance', 'hardcore', 'force-gamemode', 'allow-flight'
        ]);

        const visibleGroups = computed(() => {
            const filter = filterText.value.toLowerCase().trim();
            const groups = [];

            const isBasic = (key) => {
                if (showAdvancedProperties.value) return true;
                return BASIC_KEYS.has(key);
            };

            for (const group of rawGroups.value) {
                const items = rawProperties.value.filter(p => group.keys.includes(p.key) && isBasic(p.key));
                const filtered = filter
                    ? items.filter(p => p.key.toLowerCase().includes(filter) || String(p.value).toLowerCase().includes(filter))
                    : items;
                if (filtered.length > 0) {
                    groups.push({ titleKey: group.titleKey, items: filtered });
                }
            }

            const ungrouped = rawProperties.value.filter(p => !p.grouped && isBasic(p.key));
            const filteredUngrouped = filter
                ? ungrouped.filter(p => p.key.toLowerCase().includes(filter) || String(p.value).toLowerCase().includes(filter))
                : ungrouped;
            if (filteredUngrouped.length > 0) {
                groups.push({ titleKey: 'properties.groups.other', items: filteredUngrouped });
            }

            return groups;
        });

        const loadProperties = async () => {
            try {
                const res = await api.get('/api/server/properties');
                rawProperties.value = res.data.properties;
                rawGroups.value = res.data.groups;
                rawSchema.value = res.data.schema;
                notFound.value = false;

                for (const prop of res.data.properties) {
                    formModel[prop.key] = prop.value;
                }
            } catch (e) {
                if (e.response?.status === 404) {
                    notFound.value = true;
                } else {
                    showToast($t('common.error'), 'danger');
                }
            }
        };

        const loadFileContent = async () => {
            try {
                const res = await api.get(`/api/files/content?path=server.properties`);
                fileContent.value = res.data.content;
            } catch (e) {
                fileContent.value = '# Error reading server.properties';
            }
        };

        const saveConfig = async () => {
            saving.value = true;
            try {
                if (editMode.value === 'gui') {
                    const updates = {};
                    for (const prop of rawProperties.value) {
                        const newVal = formModel[prop.key];
                        if (newVal !== undefined && newVal !== prop.value) {
                            if (prop.type === 'boolean') updates[prop.key] = newVal ? 'true' : 'false';
                            else updates[prop.key] = String(newVal);
                        }
                    }
                    if (Object.keys(updates).length > 0) {
                        await api.post('/api/server/properties', { properties: updates });
                        await loadProperties();
                    }
                } else {
                    await api.post('/api/files/save', { filepath: 'server.properties', content: fileContent.value });
                }
                showToast($t('properties.restart_tips'));
            } catch (e) {
                showToast($t('common.error'), 'danger');
            } finally {
                saving.value = false;
            }
        };

        const toggleEditMode = () => {
            if (editMode.value === 'text') {
                loadProperties();
                editMode.value = 'gui';
            } else {
                loadFileContent();
                editMode.value = 'text';
            }
        };

        const updateIconPreview = () => {
            iconUrl.value = `/api/server/icon?t=${store.serverIconVersion}`;
        };
        const iconLoadError = () => {
            hasCustomIcon.value = false;
        };

        watch(() => store.serverIconVersion, updateIconPreview);


        const uploadIcon = async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const resizedBlob = await resizeImageTo64x64Png(file);
                const fd = new FormData();
                fd.append('icon', resizedBlob, 'server-icon.png');
                
                await api.post('/api/server/icon', fd);
                showToast($t('properties.icon_auto_converted'), 'success');
                store.serverIconVersion = Date.now();
                e.target.value = '';
            } catch (err) {
                console.error(err);
                showToast('common.error', 'danger');
            }
        };

        const deleteIcon = async () => {
            openModal({
                title: $t('properties.server_icon'),
                message: $t('properties.reset_icon_confirm'),
                callback: async () => {
                    try {
                        await api.delete('/api/server/icon');
                        showToast($t('common.success'));
                        store.serverIconVersion = Date.now();
                        hasCustomIcon.value = false;
                    } catch (err) {
                        const msg = err.response?.data?.error || err.message || 'common.error';
                        showToast(msg, 'danger');
                    }
                }
            });
        };

        const askReinstall = () => {
            openModal({
                title: $t('panel_settings.reinstall'),
                message: $t('panel_settings.reinstall_confirm'),
                callback: async () => {
                    try {
                        await api.post('/api/setup/reinstall');
                        showToast($t('panel_settings.reinstall_success'));
                        store.isSetup = false;
                        store.view = 'dashboard';
                    } catch (e) {
                        showToast((e.response?.data?.error || e.message), 'danger');
                    }
                }
            });
        };

        const openFabricModal = () => {
            selectedMc.value = '';
            selectedLoader.value = '';
            loaderVersions.value = [];
            modalLoaderType.value = currentLoaderType.value;
            fabricModalVisible.value = true;
            if (mcVersions.value.length === 0) fetchMcVersions();
        };

        const closeFabricModal = () => {
            fabricModalVisible.value = false;
        };

        const fetchCurrentVersion = async () => {
            try {
                const res = await api.get('/api/loader/current-version');
                currentVersion.mc = res.data.mc;
                currentVersion.loader = res.data.loader;
                currentLoaderType.value = res.data.loaderType || 'fabric';
            } catch (e) { }
        };

        const fetchMcVersions = async () => {
            loadingMcVersions.value = true;
            try {
                const res = await api.get('/api/loader/versions/mc', { params: { loaderType: modalLoaderType.value } });
                mcVersions.value = res.data;
            } catch (e) {
                showToast($t('properties.fetch_versions_fail'), 'danger');
            } finally {
                loadingMcVersions.value = false;
            }
        };

        const handleMcChange = () => {
            if (modalLoaderType.value === 'vanilla') {
                selectedLoader.value = 'standard';
                loaderVersions.value = ['standard'];
            } else {
                fetchLoaderVersions();
            }
        };

        const fetchLoaderVersions = async () => {
            if (!selectedMc.value) return;
            if (modalLoaderType.value === 'vanilla') {
                selectedLoader.value = 'standard';
                loaderVersions.value = ['standard'];
                return;
            }
            loadingLoaderVersions.value = true;
            selectedLoader.value = '';
            loaderVersions.value = [];
            try {
                const res = await api.get(`/api/loader/versions/loader/${selectedMc.value}`, { params: { loaderType: modalLoaderType.value } });
                loaderVersions.value = res.data;
                if (isPluginLoader(modalLoaderType.value) && Array.isArray(res.data) && res.data.length > 0) {
                    selectedLoader.value = res.data[0];
                }
            } catch (e) {
                showToast($t('properties.fetch_versions_fail'), 'danger');
            } finally {
                loadingLoaderVersions.value = false;
            }
        };

        const changeLoaderVersion = async () => {
            const finalLoader = modalLoaderType.value === 'vanilla' ? 'standard' : selectedLoader.value;
            if (!selectedMc.value || !finalLoader) return;
            const coreName = formatLoaderName(modalLoaderType.value);
            openModal({
                title: $t('properties.change_version'),
                message: $t('properties.change_version_confirm', { type: coreName, mc: selectedMc.value, loader: finalLoader }),
                callback: async () => {
                    fabricChanging.value = true;
                    closeFabricModal();
                    store.task.visible = true;
                    store.task.title = $t('properties.version_changing');
                    store.task.message = `${coreName}: ${selectedMc.value} / ${finalLoader}`;
                    store.task.fileName = '';
                    store.task.percent = 0;
                    store.task.processedSize = 0;
                    store.task.totalSize = 0;
                    store.task.speed = 0;
                    store.task.canCancel = false;
                    store.task.onCancel = null;
                    try {
                        await api.post('/api/loader/change-version', {
                            gameVersion: selectedMc.value,
                            loaderVersion: finalLoader,
                            loaderType: modalLoaderType.value
                        });
                        fabricChanging.value = false;
                        store.task.visible = false;
                        showToast($t('properties.version_change_success'));
                        fetchCurrentVersion();
                    } catch (e) {
                        fabricChanging.value = false;
                        store.task.visible = false;
                        showToast(e.response?.data?.error || $t('common.error'), 'danger');
                    }
                }
            });
        };

        onMounted(() => {
            loadProperties();
            updateIconPreview();
            fetchCurrentVersion();
        });

        return {
            editMode, fileContent, formModel, notFound,
            saveConfig, toggleEditMode, iconUrl, iconInput,
            uploadIcon, deleteIcon, updateIconPreview, iconLoadError, hasCustomIcon,
            askReinstall,
            currentVersion, currentLoaderType, mcVersions, loaderVersions, selectedMc, selectedLoader,
            loadingMcVersions, loadingLoaderVersions, fabricChanging, fabricModalVisible,
            modalLoaderType, isPluginLoader, formatLoaderName, pluginLoaderTypes, moddedLoaderTypes, vanillaLoaderTypes,
            selectModalLoaderType, handleMcChange,
            openFabricModal, closeFabricModal, fetchLoaderVersions, changeLoaderVersion, store,
            filterText, visibleGroups, getLabel, getPropertyDescription, saving, showAdvancedProperties, mobileToolbarOpen
        };
    }
};
