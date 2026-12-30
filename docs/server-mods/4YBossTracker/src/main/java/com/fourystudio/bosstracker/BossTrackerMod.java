package com.fourystudio.bosstracker;

import net.fabricmc.api.DedicatedServerModInitializer;
import net.fabricmc.fabric.api.entity.event.v1.ServerLivingEntityEvents;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerLifecycleEvents;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.damagesource.DamageSource;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.projectile.Projectile;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 4YPanel 服务端扩展：精准追踪玩家对世界 Boss（tag pg_worldboss）造成的实际伤害。
 *
 * 原理：
 * 1. ALLOW_DAMAGE（伤害结算前）记录受击前血量与实际造成伤害的玩家（支持近战、弓箭/弹射物、三叉戟等）；
 * 2. AFTER_DAMAGE（普通伤害）与 AFTER_DEATH（致命伤害）读取结算后血量，差值即实际掉血；
 * 3. 通过原版指令 scoreboard players add <player> pg_wbdmg <damage*10> 写入计分板（0.1 点血为单位，与 damage_dealt 口径一致）；
 * 4. 启动时创建 pg_wbtrack 目标并设置 #ready=1，供卷轴自动识别扩展已安装。
 */
public final class BossTrackerMod implements DedicatedServerModInitializer {
    private static final Logger LOGGER = LoggerFactory.getLogger("4YBossTracker");
    private static final String BOSS_TAG = "pg_worldboss";
    private static final String OBJECTIVE = "pg_wbdmg";

    private record PendingHit(String playerName, float beforeHealth) {}

    private static final Map<Integer, PendingHit> PENDING = new ConcurrentHashMap<>();
    private static volatile MinecraftServer server;

    @Override
    public void onInitializeServer() {
        ServerLifecycleEvents.SERVER_STARTED.register(srv -> {
            server = srv;
            runCommand(srv, "scoreboard objectives add pg_wbtrack dummy");
            runCommand(srv, "scoreboard players set #ready pg_wbtrack 1");
            LOGGER.info("[4YBossTracker] 已启用：世界Boss伤害精准统计（含远程/药水伤害）");
        });
        ServerLifecycleEvents.SERVER_STOPPED.register(srv -> {
            PENDING.clear();
            server = null;
        });

        ServerLivingEntityEvents.ALLOW_DAMAGE.register((entity, source, amount) -> {
            try {
                if (!entity.entityTags().contains(BOSS_TAG)) return true;
                ServerPlayer player = resolvePlayer(source);
                if (player == null) return true;
                PENDING.put(entity.getId(), new PendingHit(player.getScoreboardName(), Math.max(0.0F, entity.getHealth())));
            } catch (Throwable ignored) {}
            return true;
        });

        ServerLivingEntityEvents.AFTER_DAMAGE.register((entity, source, originalDamage, amount, blocked) -> {
            try {
                if (blocked || !entity.entityTags().contains(BOSS_TAG)) return;
                applyHit(entity);
            } catch (Throwable ignored) {}
        });

        ServerLivingEntityEvents.AFTER_DEATH.register((entity, source) -> {
            try {
                if (!entity.entityTags().contains(BOSS_TAG)) return;
                applyHit(entity);
            } catch (Throwable ignored) {}
        });
    }

    private static ServerPlayer resolvePlayer(DamageSource source) {
        if (source == null) return null;
        Entity causing = source.getEntity();
        if (causing instanceof ServerPlayer player) return player;
        Entity direct = source.getDirectEntity();
        if (direct instanceof ServerPlayer player) return player;
        if (direct instanceof Projectile projectile && projectile.getOwner() instanceof ServerPlayer player) return player;
        if (causing instanceof Projectile projectile && projectile.getOwner() instanceof ServerPlayer player) return player;
        return null;
    }

    private static void applyHit(LivingEntity entity) {
        PendingHit hit = PENDING.remove(entity.getId());
        if (hit == null) return;
        float after = Math.max(0.0F, entity.getHealth());
        float dealt = hit.beforeHealth() - after;
        if (!(dealt > 0.0F)) return;
        int raw = Math.max(1, Math.round(dealt * 10.0F));
        MinecraftServer srv = server;
        if (srv == null) return;
        // 玩家名已在 ServerPlayer#getScoreboardName 中合法化；避免任何换行/控制字符
        String name = hit.playerName().replaceAll("[^A-Za-z0-9_.-]", "");
        if (name.isEmpty()) return;
        runCommand(srv, "scoreboard players add " + name + " " + OBJECTIVE + " " + raw);
    }

    private static void runCommand(MinecraftServer srv, String command) {
        try {
            srv.getCommands().performPrefixedCommand(srv.createCommandSourceStack(), command);
        } catch (Throwable ignored) {}
    }
}
