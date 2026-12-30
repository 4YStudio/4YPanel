/**
 * 云语软件中心 4YPanel - 卷轴系统 Bridge API v1 TypeScript 类型定义
 * 4YPanel Scroll Bridge API (强制兼容层契约)
 *
 * 重要：旧式直通接口（sendCommand / onLog / onChat / broadcast 等）已移除，
 * 卷轴必须通过语义 API + 能力声明与 MC 实例交互。
 */

export const BRIDGE_API_VERSION = '1';

export type LocalizedString = string | { zh?: string; en?: string; [lang: string]: string | undefined };

/** 能力 ID（由兼容层统一维护；未知能力 ID 会导致 manifest 校验失败） */
export type CapabilityId =
    // 玩家
    | 'players.list' | 'players.kick' | 'players.position' | 'players.stats'
    | 'players.give' | 'players.teleport' | 'players.effect' | 'players.damage' | 'players.game_mode'
    | 'players.health' | 'players.game_mode.read' | 'players.clear_inventory' | 'players.count_item' | 'players.remove_item'
    | 'players.food' | 'players.xp' | 'players.xp.add' | 'players.clear_effects' | 'players.spawnpoint'
    // 世界
    | 'world.time.get' | 'world.time.set' | 'world.time.add'
    | 'world.weather.get' | 'world.weather.set'
    | 'world.clear_items'
    | 'world.entities.spawn' | 'world.entities.query' | 'world.entities.remove' | 'world.entities.mount' | 'world.entities.effect'
    | 'world.chunks.forceload' | 'world.terrain.findSurface' | 'world.bossbar'
    | 'world.gamerules.get' | 'world.gamerules.set'
    | 'scoreboard.read' | 'scoreboard.write' | 'teams.write'
    // 服务器
    | 'server.status' | 'server.save' | 'server.stop' | 'server.settings'
    | 'server.allowlist' | 'server.operators' | 'server.bans' | 'server.ip_bans'
    // 消息 / 命令
    | 'messages.send' | 'messages.actionbar' | 'messages.title' | 'messages.sound'
    | 'commands.register'
    // 事件
    | 'events.player.join' | 'events.player.quit' | 'events.player.chat'
    | 'events.player.death' | 'events.player.advancement' | 'events.player.bed_events'
    | 'events.server.start' | 'events.server.stop' | 'events.server.saved' | 'events.server.saving'
    | 'events.server.status' | 'events.server.activity' | 'events.server.management'
    | 'events.world.gamerules' | 'events.world.upgrade'
    | 'events.world.time' | 'events.world.weather' | 'events.world.explosion'
    // 版本特性能力（用于条件适配）
    | 'entity.villager.trade' | 'ui.dialog'
    | (string & {});

export type ScrollPermission =
    | '*' | 'command' | 'events' | 'storage' | 'schedule'
    | 'players' | 'service' | 'http' | 'files';

export interface ScrollConfigFieldSchema {
    type?: 'text' | 'string' | 'textarea' | 'number' | 'boolean' | 'select';
    title?: string;
    description?: string;
    default?: string | number | boolean;
    min?: number;
    max?: number;
    maxLength?: number;
    options?: Array<string | { label?: string; value: string | number }>;
}

export interface ScrollManifest {
    id: string;
    /** 必填：Bridge API 大版本，目前为 "1"；缺失/不匹配将被拒绝安装与加载 */
    apiVersion: '1';
    /** 必填（可为空数组）：没有这些能力时卷轴无法运行，引擎将拒绝启用并展示原因 */
    requires?: CapabilityId[];
    /** 可选：缺失时卷轴仍会加载，由卷轴自行用 scroll.capabilities.has(...) 降级 */
    optional?: CapabilityId[];
    name: LocalizedString;
    version?: string;
    author?: string;
    description?: LocalizedString;
    icon?: string;
    color?: string;
    category?: string;
    main?: string;
    defaultEnabled?: boolean;
    enabled?: boolean;
    minVersion?: string;
    maxVersion?: string;
    permissions?: ScrollPermission[];
    dependencies?: string[];
    allowedHosts?: string[];
    configSchema?: Record<string, ScrollConfigFieldSchema> | Array<ScrollConfigFieldSchema & { key: string }>;
    config?: Record<string, any>;
}

export type BridgeErrorCode =
    | 'CAPABILITY_UNAVAILABLE'
    | 'UNSUPPORTED_VERSION'
    | 'SERVER_NOT_READY'
    | 'TIMEOUT'
    | 'RATE_LIMITED'
    | 'INVALID_ARGUMENT'
    | 'INTERNAL'
    | 'LEGACY_SCROLL_UNSUPPORTED'
    | 'UNSUPPORTED_API_VERSION'
    | 'INVALID_MANIFEST'
    | 'UNKNOWN_CAPABILITY'
    | 'FORBIDDEN_API';

export interface BridgeErrorPayload {
    ok: false;
    error: {
        code: BridgeErrorCode;
        message: string;
        capability?: CapabilityId;
        details?: any;
    };
}

export interface PlayerRef {
    id: string | null;
    name: string;
}

export interface PlayerInfo {
    id: string | null;
    name: string;
    pos: { x: number; y: number; z: number } | null;
    dimension: 'overworld' | 'the_nether' | 'the_end' | string | null;
    health: number | null;
    gameMode: string | null;
    food: number | null;
    level: number | null;
    online: boolean;
}

export interface PlayerStats {
    playSeconds: number;
    distanceMeters: number;
    mined: number;
    kills: number;
    deaths: number;
    crafted: number;
    used: number;
    pickedUp: number;
    broken: number;
    traded: number;
    fishCaught: number;
    animalsBred: number;
    slept: number;
    jumps: number;
}

/** 便携消息内容模型：字符串（支持传统 § 颜色代码）或结构化对象 */
export type MessageContent =
    | string
    | {
        text: string;
        color?: string;
        bold?: boolean;
        italic?: boolean;
        underlined?: boolean;
        obfuscated?: boolean;
        strikethrough?: boolean;
        click?: string | { action: string; value?: string; [key: string]: any };
        hover?: string | { action?: string; contents?: string; [key: string]: any };
    };

export interface DeathEvent {
    instanceId: string;
    player: PlayerRef;
    reasonCode: 'fall' | 'lava' | 'drown' | 'explosion' | 'player' | 'mob' | 'fire'
    | 'cactus' | 'void' | 'starvation' | 'freeze' | 'suffocation' | 'magic'
    | 'thorns' | 'falling_block' | 'lightning' | 'sonic_boom' | 'dragon' | 'unknown' | string;
    message: string;
    raw?: string;
    at: number;
}

export interface ScrollEvents {
    once(eventName: string, handler: (ev: any) => any): () => void;
    on(eventName: 'player.join', handler: (ev: { instanceId: string; player: PlayerRef; at: number }) => any): () => void;
    on(eventName: 'player.quit', handler: (ev: { instanceId: string; player: PlayerRef; at: number }) => any): () => void;
    on(eventName: 'player.chat', handler: (ev: { instanceId: string; player: PlayerRef; message: string; raw?: string; at: number }) => any): () => void;
    on(eventName: 'player.death', handler: (ev: DeathEvent) => any): () => void;
    on(eventName: 'player.advancement', handler: (ev: { instanceId: string; player: PlayerRef; advancement: string; at: number }) => any): () => void;
    on(eventName: 'player.bed_enter' | 'player.bed_leave', handler: (ev: { instanceId: string; player: PlayerRef; at: number }) => any): () => void;
    on(eventName: 'server.start' | 'server.stop' | 'server.saved' | 'server.saving', handler: (ev: { instanceId: string; at: number }) => any): () => void;
    on(eventName: 'server.status', handler: (ev: { instanceId: string; at: number; status: any }) => any): () => void;
    on(eventName: 'server.activity', handler: (ev: { instanceId: string; at: number }) => any): () => void;
    on(eventName: 'server.management', handler: (ev: { instanceId: string; at: number; group: string; action: string; entry: any }) => any): () => void;
    on(eventName: 'world.gamerules.updated', handler: (ev: { instanceId: string; at: number; gamerule: any }) => any): () => void;
    on(eventName: 'world.upgrade', handler: (ev: { instanceId: string; at: number; phase: string; progress?: number; reason?: string }) => any): () => void;
    on(eventName: 'world.explosion', handler: (ev: { instanceId: string; source: string; message: string; at: number }) => any): () => void;
    on(eventName: 'world.time' | 'world.weather' | string, handler: (ev: any) => any): () => void;
}

export interface ScrollCapabilities {
    has(id: CapabilityId): boolean;
    list(): CapabilityId[];
    missing(ids: CapabilityId[]): CapabilityId[];
    /** 缺少任一能力时抛出 BridgeError(CAPABILITY_UNAVAILABLE) */
    require(ids: CapabilityId[] | CapabilityId): true;
}

export interface ScrollMcInfo {
    readonly version: string | null;
    readonly loader: string | null;
    readonly core: string | null;
    readonly protocol: number | null;
    atLeast(version: string): boolean;
}

export interface ScrollPlayersApi {
    list(): Promise<PlayerRef[]>;
    get(player: string | { id?: string; name?: string }): Promise<PlayerInfo>;
    stats(player: string): Promise<PlayerStats | null>;
    give(player: string, item: string, count?: number): Promise<boolean>;
    teleport(player: string, destination: { x: number; y: number; z: number } | string): Promise<boolean>;
    kick(player: string, message?: string): Promise<boolean>;
    effect(player: string, effectId: string, options?: { seconds?: number; amplifier?: number; hideParticles?: boolean }): Promise<boolean>;
    damage(player: string, amount: number, options?: { type?: string }): Promise<boolean>;
    setGameMode(player: string, mode: 'survival' | 'creative' | 'adventure' | 'spectator'): Promise<boolean>;
    has(player: string): Promise<boolean>;
    onlineCount(): Promise<number>;
    clearInventory(player: string): Promise<boolean>;
    countItem(player: string, item: string): Promise<number>;
    removeItem(player: string, item: string, count?: number): Promise<boolean>;
    addExperience(player: string, levels: number): Promise<boolean>;
    clearEffects(player: string): Promise<boolean>;
    setSpawn(player: string, pos?: { x: number; y: number; z: number }): Promise<boolean>;
}

export interface ScrollWorldApi {
    time: {
        get(): Promise<number>;
        set(ticks: number): Promise<boolean>;
        add(ticks: number): Promise<boolean>;
        setDay(): Promise<boolean>;
        setNight(): Promise<boolean>;
        isDay(): Promise<boolean>;
    };
    weather: {
        get(): Promise<'clear' | 'rain' | 'thunder'>;
        set(state: 'clear' | 'rain' | 'thunder'): Promise<boolean>;
    };
    gamerules(): Promise<Record<string, string | number | boolean>>;
    getGamerule(key: string): Promise<string | number | boolean | undefined>;
    setGamerule(key: string, value: string | number | boolean): Promise<boolean>;
    clearItems(): Promise<boolean>;
    entities: {
        spawn(type: string, pos: { x: number; y: number; z: number }, options?: {
            tags?: string[];
            tag?: string;
            name?: MessageContent;
            maxHealth?: number;
            health?: number;
            attackDamage?: number;
            armor?: number;
            movementSpeed?: number;
            knockbackResistance?: number;
            followRange?: number;
            persistent?: boolean;
            noAI?: boolean;
            noGravity?: boolean;
            glowing?: boolean;
            invulnerable?: boolean;
            dimension?: string;
            equipment?: Array<{ slot: 'weapon.mainhand' | 'weapon.offhand' | 'armor.head' | 'armor.chest' | 'armor.legs' | 'armor.feet'; item: string }>;
            effects?: Array<{ id: string; seconds?: number; amplifier?: number; hideParticles?: boolean }>;
            clearDrops?: boolean;
            noZombification?: boolean;
        }): Promise<boolean>;
        query(selector: string, options?: { dimension?: string; includePos?: boolean }): Promise<{ exists: boolean; count: number; health: number | null; pos?: { x: number; y: number; z: number } | null }>;
        remove(selector: string, options?: { dimension?: string }): Promise<boolean>;
        mount(riderSelector: string, vehicleSelector: string, options?: { dimension?: string }): Promise<boolean>;
        effect(selector: string, effectId: string, options?: { seconds?: number; amplifier?: number; hideParticles?: boolean; dimension?: string }): Promise<boolean>;
    };
    chunks: {
        forceLoad(pos: { x: number; z: number }, options?: { dimension?: string }): Promise<boolean>;
        release(pos: { x: number; z: number }, options?: { dimension?: string }): Promise<boolean>;
        isForceLoaded(pos: { x: number; z: number }, options?: { dimension?: string }): Promise<boolean | null>;
    };
    terrain: {
        findSurface(center: { x: number; z: number }, options?: { minDistance?: number; maxDistance?: number; maxHeight?: number; dimension?: string; requireSafe?: boolean; attempts?: number }): Promise<{ x: number; y: number; z: number } | null>;
    };
    bossbar: {
        show(id: string, title: MessageContent, options?: { color?: string; style?: string; max?: number; value?: number; players?: string; visible?: boolean }): Promise<boolean>;
        update(id: string, options?: { color?: string; style?: string; max?: number; value?: number }): Promise<boolean>;
        clear(id: string): Promise<boolean>;
    };
    scoreboard: {
        addObjective(objective: string, criterion?: string): Promise<boolean>;
        removeObjective(objective: string): Promise<boolean>;
        setScore(objective: string, entry: string, value: number): Promise<boolean>;
        getScore(objective: string, entry: string): Promise<number | null>;
        resetScore(objective: string, entry: string): Promise<boolean>;
        enableTrigger(objective: string, entry: string): Promise<boolean>;
    };
    teams: {
        create(name: string): Promise<boolean>;
        remove(name: string): Promise<boolean>;
        setPrefix(name: string, content: MessageContent): Promise<boolean>;
        setSuffix(name: string, content: MessageContent): Promise<boolean>;
        setColor(name: string, color: string): Promise<boolean>;
        join(team: string, player: string): Promise<boolean>;
        leave(player: string): Promise<boolean>;
    };
}

export interface ScrollServerApi {
    status(): Promise<{ started: boolean; version: { name: string | null; protocol: number | null }; onlineCount: number }>;
    save(flush?: boolean): Promise<boolean>;
    stop(): Promise<boolean>;
    settings(): Promise<Record<string, any>>;
    getSetting(key: string): Promise<any>;
    setSetting(key: string, value: any): Promise<any>;
    broadcast(content: MessageContent): Promise<boolean>;
    allowlist: {
        list(): Promise<Array<{ id: string | null; name: string }>>;
        add(players: string | string[] | Array<{ name?: string; id?: string }>): Promise<any[]>;
        remove(players: string | string[] | Array<{ name?: string; id?: string }>): Promise<any[]>;
        clear(): Promise<any[]>;
        enable(): Promise<any>;
        disable(): Promise<any>;
    };
    operators: {
        list(): Promise<any[]>;
        add(players: any | any[]): Promise<any[]>;
        remove(players: any | any[]): Promise<any[]>;
        clear(): Promise<any[]>;
    };
    bans: {
        list(): Promise<any[]>;
        add(entries: any | any[]): Promise<any[]>;
        remove(entries: any | any[]): Promise<any[]>;
        clear(): Promise<any[]>;
    };
    ipBans: {
        list(): Promise<any[]>;
        add(entries: any | any[]): Promise<any[]>;
        remove(entries: any | any[]): Promise<any[]>;
        clear(): Promise<any[]>;
    };
}

export interface ScrollMessagesApi {
    send(target: string | { id?: string; name?: string }, content: MessageContent): Promise<boolean>;
    actionbar(target: string | { id?: string; name?: string }, content: MessageContent): Promise<boolean>;
    title(target: string | { id?: string; name?: string }, options: { title?: MessageContent; subtitle?: MessageContent; fadeIn?: number; stay?: number; fadeOut?: number }): Promise<boolean>;
    sound(target: string | { id?: string; name?: string }, soundId: string, options?: { volume?: number; pitch?: number }): Promise<boolean>;
    broadcast(content: MessageContent): Promise<boolean>;
    dialog(player: string, dialogSpec: Record<string, any>): Promise<boolean>;
}

export interface ScrollCommandContext {
    instanceId: string;
    player: string;
    command: string;
    alias: string;
    args: string[];
    argsText: string;
    message: string;
    raw: string;
    scrollName: string;
    reply(message: string): any;
    sendMessage(message: string): any;
    broadcast(message: string): any;
    sendActionBar(message: string): any;
    playSound(sound?: string): any;
    dataDir: string;
    storage: StorageAdapter;
    playerData: PlayerDataAPI;
    sharedStorage: StorageAdapter;
    service: {
        register<T = any>(name: string, impl: T): () => void;
        get<T = any>(name: string): T | null;
        has(name: string): boolean;
        list(): string[];
    };
}

export interface ScrollFileStat {
    path: string;
    size: number;
    isFile: boolean;
    isDirectory: boolean;
    mtimeMs: number;
    ctimeMs: number;
}

export interface ScrollFileEntry {
    name: string;
    path: string;
    isDirectory: boolean;
    isFile: boolean;
    size: number;
    mtimeMs: number | null;
}

export interface ScrollFilesApi {
    /** Read a file from the scroll data dir (utf8 string by default; encoding:'buffer' returns Buffer) */
    read(relative: string, options?: { encoding?: string }): Promise<string | Buffer>;
    write(relative: string, data: string | Buffer | Uint8Array, options?: { createDirs?: boolean }): Promise<{ path: string; bytes: number }>;
    append(relative: string, data: string | Buffer | Uint8Array): Promise<{ path: string; bytes: number }>;
    delete(relative: string, options?: { recursive?: boolean }): Promise<boolean>;
    exists(relative: string): Promise<boolean>;
    stat(relative: string): Promise<ScrollFileStat | null>;
    list(relative?: string): Promise<ScrollFileEntry[]>;
    mkdir(relative: string): Promise<boolean>;
    /** Read-only access to a file inside the scroll package directory */
    readPackage(relative: string, options?: { encoding?: string }): Promise<string | Buffer>;
    /** Read-only access to whitelisted instance files (server.properties / usercache.json / player stats) */
    readInstance(relative: string, options?: { encoding?: string }): Promise<string | Buffer>;
    download(url: string, relative: string, options?: { timeout?: number; headers?: Record<string, string>; maxRedirects?: number; maxBytes?: number }): Promise<{ path: string; bytes: number; status: number; headers: Record<string, any> }>;
    upload(relative: string, url: string, options?: { method?: string; timeout?: number; headers?: Record<string, string>; maxRedirects?: number }): Promise<{ path: string; bytes: number; status: number; headers: Record<string, any> }>;
}

export interface ScrollCommandsApi {
    register(options: {
        command: string;
        usage?: string;
        aliases?: string[];
        description?: string;
        hidden?: boolean;
        adminOnly?: boolean;
        cooldown?: number;
        handler?: (ctx: ScrollCommandContext) => void | Promise<void>;
    }): void;
}

export interface StorageAdapter<T = any> {
    get(key: string, defaultValue?: T): T;
    set(key: string, value: T): void;
    delete(key: string): void;
    has(key: string): boolean;
    keys(): string[];
    getAll(): Record<string, T>;
    clear(): void;
}

export interface PlayerProfile {
    name?: string;
    uuid?: string;
    createdAt?: number;
    updatedAt?: number;
    [key: string]: any;
}

export interface LeaderboardEntry {
    key: string;
    name: string;
    uuid: string | null;
    value: number;
    profile: PlayerProfile;
}

export interface PlayerDataAPI {
    keyOf(player: string): string;
    get(player: string): PlayerProfile | null;
    set(player: string, patch: Record<string, any>): PlayerProfile;
    add(player: string, field: string, delta?: number): number;
    increment(player: string, field: string, delta?: number): number;
    remove(player: string): boolean;
    all(): Array<PlayerProfile & { key: string }>;
    leaderboard(field: string, limit?: number): LeaderboardEntry[];
}

export interface ScrollContext {
    id: string;
    instanceId: string;
    manifest: ScrollManifest;
    config: Record<string, any>;

    /** Bridge API 版本信息 */
    api: { readonly version: string };

    /** 当前运行环境（版本/加载器/核心） */
    mc: ScrollMcInfo;

    /** 能力查询（诚实反映当前实例支持情况） */
    capabilities: ScrollCapabilities;

    events: ScrollEvents;
    players: ScrollPlayersApi;
    world: ScrollWorldApi;
    server: ScrollServerApi;
    messages: ScrollMessagesApi;
    commands: ScrollCommandsApi;
    /** Controlled file API (requires files permission; sandboxed to scroll data dir + read-only package/instance whitelist) */
    files: ScrollFilesApi;

    /** 每个卷轴独立的数据目录：instances/<id>/scrolls/.data/<scrollId>/ */
    dataDir: string;
    getDataDir(): string;
    dataPath(relative: string): string;
    storageFile: string;

    logger: {
        info(...args: any[]): void;
        warn(...args: any[]): void;
        error(...args: any[]): void;
    };

    storage: StorageAdapter;
    sharedStorage: StorageAdapter;
    playerData: PlayerDataAPI;

    schedule(intervalMs: number, taskFn: (instanceId: string) => any): () => void;
    scheduleOnce(delayMs: number, taskFn: (instanceId: string) => any): () => void;
    scheduleCron(expr: string, taskFn: (payload: { instanceId: string; date: Date }) => any): () => void;
    sleep(ms: number): Promise<void>;

    /** Register e.g. 'panel:' + scroll.id with a ScrollPanelService to expose a generic panel UI. */
    registerService<T = any>(name: string, service: T): () => void;
    getService<T = any>(name: string): T | null;
    hasService(name: string): boolean;
    listServices(): string[];

    http: {
        request(options?: { method?: string; url: string; data?: any; timeout?: number; headers?: Record<string, string> }): Promise<any>;
        get(url: string, options?: { timeout?: number; headers?: Record<string, string> }): Promise<any>;
        post(url: string, data?: any, options?: { timeout?: number; headers?: Record<string, string> }): Promise<any>;
        delete(url: string, options?: { timeout?: number; headers?: Record<string, string> }): Promise<any>;
    };
}

/** Generic scroll operation panel protocol (registerService with getPanel/invokePanelAction). */
export interface ScrollPanelStatusItem {
    label: string;
    value: string | number;
    tone?: 'secondary' | 'success' | 'warning' | 'danger';
    mono?: boolean;
    title?: string;
}
export interface ScrollPanelFieldOption { value: string; label: string; }
export interface ScrollPanelField {
    key: string;
    type: 'select' | 'boolean' | 'text' | 'number';
    label: string;
    default?: string | number | boolean;
    options?: ScrollPanelFieldOption[];
    help?: string;
    disabled?: boolean;
}
export interface ScrollPanelAction {
    id: string;
    label: string;
    icon?: string;
    style?: string;
    confirm?: string;
    disabled?: boolean;
    tooltip?: string;
    fields?: string[];
}
export interface ScrollPanelDescriptor {
    title?: string;
    subtitle?: string;
    icon?: string;
    refreshMs?: number;
    status?: ScrollPanelStatusItem[];
    fields?: ScrollPanelField[];
    actions?: ScrollPanelAction[];
}
export interface ScrollPanelActionResponse {
    ok?: boolean;
    message?: string;
    error?: string;
    panel?: ScrollPanelDescriptor;
}
export interface ScrollPanelService {
    getPanel(): ScrollPanelDescriptor | Promise<ScrollPanelDescriptor>;
    invokePanelAction(action: string, values: Record<string, any>): ScrollPanelActionResponse | Promise<ScrollPanelActionResponse>;
}

export type ScrollEntry = (scroll: ScrollContext) => Promise<{ destroy?: () => void | Promise<void> } | void> | { destroy?: () => void | Promise<void> } | void;
