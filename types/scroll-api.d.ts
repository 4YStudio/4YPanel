/**
 * 云语软件中心 4YPanel - 卷轴系统 TypeScript 类型定义
 * 4YPanel Scroll Script API Definitions
 */

export type LocalizedString = string | { zh?: string; en?: string; [lang: string]: string | undefined };

export type ScrollPermission =
    | '*' | 'command' | 'events' | 'storage' | 'schedule'
    | 'players' | 'service' | 'http';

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
    /** 可选能力声明；不声明时保持旧版卷轴完全兼容（允许全部 API） */
    permissions?: ScrollPermission[];
    /** 依赖的其他卷轴 ID（仅提示/检查，不阻塞加载） */
    dependencies?: string[];
    /** 允许 HTTP 请求访问的域名白名单（如 ["api.example.com"]），留空则允许任意 http/https */
    allowedHosts?: string[];
    configSchema?: Record<string, ScrollConfigFieldSchema> | Array<ScrollConfigFieldSchema & { key: string }>;
    config?: Record<string, any>;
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

export interface ScrollCommandOptions {
    command: string;
    usage?: string;
    aliases?: string[];
    description?: string;
    hidden?: boolean;
    adminOnly?: boolean;
    /** 冷却秒数（按玩家） */
    cooldown?: number;
    handler?: (ctx: ScrollCommandContext) => void | Promise<void>;
}

export interface ScrollCommandContext {
    instanceId: string;
    player: string;
    command: string;
    alias: string;
    args: string[];
    argsText: string;
    message: string;
    raw?: string;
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
        register(name: string, impl: any): () => void;
        get<T = any>(name: string): T | null;
        has(name: string): boolean;
        list(): string[];
    };
}

export interface ScrollEventHandlers {
    playerJoin?: (payload: { instanceId: string; player: string; raw?: string }) => any;
    playerQuit?: (payload: { instanceId: string; player: string; raw?: string }) => any;
    chat?: (payload: { instanceId: string; player: string; message: string; raw?: string }) => any;
    death?: (payload: { instanceId: string; player: string; deathReason?: string; reason?: string; raw?: string }) => any;
    advancement?: (payload: { instanceId: string; player: string; advancement?: string; raw?: string }) => any;
    log?: (payload: { instanceId: string; line: string; raw: string }) => any;
    serverStart?: (payload: { instanceId: string }) => any;
    serverStop?: (payload: { instanceId: string }) => any;
}

export interface ScrollContext {
    id: string;
    instanceId: string;
    manifest: ScrollManifest;
    config: Record<string, any>;

    /** 每个卷轴独立的数据目录：instances/<id>/scrolls/.data/<scrollId>/ */
    dataDir: string;
    getDataDir(): string;
    /** 安全拼接数据目录内的文件路径（禁止 ../ 逃逸） */
    dataPath(relative: string): string;
    storageFile: string;

    logger: {
        info(...args: any[]): void;
        warn(...args: any[]): void;
        error(...args: any[]): void;
    };

    /** 持久化键值存储（保存在该卷轴 dataDir/storage.json） */
    storage: StorageAdapter;
    /** 实例级跨卷轴共享存储（.data/shared.json） */
    sharedStorage: StorageAdapter;
    /** 实例级跨卷轴共享玩家档案（优先按 UUID 保存，支持排行榜） */
    playerData: PlayerDataAPI;

    registerCommand(command: string | ScrollCommandOptions, description?: string, options?: Partial<ScrollCommandOptions>): void;
    registerCommands(list: Array<string | ScrollCommandOptions>): void;

    // 事件监听
    onPlayerJoin(handler: NonNullable<ScrollEventHandlers['playerJoin']>): () => void;
    onPlayerQuit(handler: NonNullable<ScrollEventHandlers['playerQuit']>): () => void;
    onChat(handler: NonNullable<ScrollEventHandlers['chat']>): () => void;
    onDeath(handler: NonNullable<ScrollEventHandlers['death']>): () => void;
    onAdvancement(handler: NonNullable<ScrollEventHandlers['advancement']>): () => void;
    onLog(handler: NonNullable<ScrollEventHandlers['log']>): () => void;
    onServerStart(handler: NonNullable<ScrollEventHandlers['serverStart']>): () => void;
    onServerStop(handler: NonNullable<ScrollEventHandlers['serverStop']>): () => void;

    /** 自定义跨卷轴事件总线 */
    onEvent(eventName: string, handler: (payload: any) => any): () => void;
    emitEvent(eventName: string, payload?: any): void;

    // 调度
    schedule(intervalMs: number, taskFn: (instanceId: string) => any): () => void;
    scheduleOnce(delayMs: number, taskFn: (instanceId: string) => any): () => void;
    /** 5 段 Cron：分 时 日 月 周（支持 * , - /），服务器本地时间 */
    scheduleCron(expr: string, taskFn: (payload: { instanceId: string; date: Date }) => any): () => void;
    sleep(ms: number): Promise<void>;

    isServerRunning(targetInstanceId?: string): boolean;
    getOnlinePlayers(targetInstanceId?: string): string[];
    sendCommand(command: string, targetInstanceId?: string): boolean;
    silenceCommandFeedback(targetInstanceId?: string): boolean;

    sendTitle(player: string, options?: { title?: string; subtitle?: string; color?: string; fadeIn?: number; stay?: number; fadeOut?: number }, targetInstanceId?: string): Promise<void>;
    sendActionBar(player: string, message: string, targetInstanceId?: string): Promise<void>;
    broadcast(message: string, targetInstanceId?: string): Promise<void>;
    sendMessage(player: string, message: string, targetInstanceId?: string): Promise<void>;
    playSound(player: string, sound?: string, targetInstanceId?: string): Promise<void>;
    sendRichMessage(player: string, component: any, targetInstanceId?: string): Promise<any>;
    sendButton(player: string, label: string, runCommand: string, hoverText?: string, targetInstanceId?: string): Promise<any>;
    sendPagedMessages(player: string, lines: string[], page?: number, pageSize?: number, title?: string): Promise<{ page: number; totalPages: number; total: number }>;

    registerService<T = any>(name: string, service: T): () => void;
    getService<T = any>(name: string): T | null;
    hasService(name: string): boolean;
    listServices(): string[];

    getMcVersion(targetInstanceId?: string): string | null;
    isModernVersion(targetInstanceId?: string): boolean;
    adaptCommand(command: string, targetInstanceId?: string): string;

    http: {
        request(options: { method?: string; url: string; data?: any; headers?: Record<string, string>; timeout?: number; [k: string]: any }): Promise<any>;
        get(url: string, options?: Record<string, any>): Promise<any>;
        post(url: string, data?: any, options?: Record<string, any>): Promise<any>;
        delete(url: string, options?: Record<string, any>): Promise<any>;
    };
}

export interface ScrollExports {
    destroy?: () => void | Promise<void>;
    cleanup?: () => void | Promise<void>;
}

export type ScrollModule = (scroll: ScrollContext) => ScrollExports | void | Promise<ScrollExports | void>;
