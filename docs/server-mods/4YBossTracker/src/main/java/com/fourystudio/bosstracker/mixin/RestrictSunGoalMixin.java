package com.fourystudio.bosstracker.mixin;

import net.minecraft.world.entity.PathfinderMob;
import net.minecraft.world.entity.ai.goal.RestrictSunGoal;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** 禁止 Boss/仆从触发原版“躲避阳光”AI（即使有抗火效果，原版仍会找阴凉/水边）。 */
@Mixin(RestrictSunGoal.class)
public abstract class RestrictSunGoalMixin {
    @Shadow
    @Final
    private PathfinderMob mob;

    @Inject(method = "canUse", at = @At("HEAD"), cancellable = true)
    private void foury$suppressRestrictSun(CallbackInfoReturnable<Boolean> cir) {
        if (mob.entityTags().contains("pg_worldboss") || mob.entityTags().contains("pg_worldboss_part") || mob.entityTags().contains("pg_worldboss_minion")) {
            cir.setReturnValue(false);
        }
    }
}
