package com.fourystudio.bosstracker.mixin;

import net.minecraft.world.entity.Mob;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** 世界 Boss 与仆从不受阳光灼烧（避免骷髅/僵尸类仆从白天掉血与找阴凉）。 */
@Mixin(Mob.class)
public abstract class MobSunlightMixin {
    @Inject(method = "isSunBurnTick", at = @At("HEAD"), cancellable = true)
    private void foury$suppressSunBurn(CallbackInfoReturnable<Boolean> cir) {
        Mob self = (Mob) (Object) this;
        if (self.entityTags().contains("pg_worldboss") || self.entityTags().contains("pg_worldboss_part") || self.entityTags().contains("pg_worldboss_minion")) {
            cir.setReturnValue(false);
        }
    }
}
