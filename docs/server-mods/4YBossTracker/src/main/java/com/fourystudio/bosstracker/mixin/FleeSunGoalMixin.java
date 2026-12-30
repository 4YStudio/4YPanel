package com.fourystudio.bosstracker.mixin;

import net.minecraft.world.entity.PathfinderMob;
import net.minecraft.world.entity.ai.goal.FleeSunGoal;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** 禁止 Boss/仆从触发原版“逃离阳光”AI，避免战斗中跑去水边/树荫。 */
@Mixin(FleeSunGoal.class)
public abstract class FleeSunGoalMixin {
    @Shadow
    @Final
    protected PathfinderMob mob;

    @Inject(method = "canUse", at = @At("HEAD"), cancellable = true)
    private void foury$suppressFleeSun(CallbackInfoReturnable<Boolean> cir) {
        if (mob.entityTags().contains("pg_worldboss") || mob.entityTags().contains("pg_worldboss_part") || mob.entityTags().contains("pg_worldboss_minion")) {
            cir.setReturnValue(false);
        }
    }
}
