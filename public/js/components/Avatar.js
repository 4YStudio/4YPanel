import { ref, watch, toRefs, computed, onUnmounted } from '/js/vue.esm-browser.js';

// 内置默认 Steve 经典像素面孔 (SVG Data URL，0网络依赖，100%兜底)
const STEVE_SVG_DATA_URL = 'data:image/svg+xml;utf8,' + encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" width="64" height="64" shape-rendering="crispEdges">
  <rect width="8" height="8" fill="#b47f63"/>
  <rect width="8" height="3" fill="#271e11"/>
  <rect x="0" y="3" width="1" height="1" fill="#271e11"/>
  <rect x="7" y="3" width="1" height="1" fill="#271e11"/>
  <rect x="1" y="4" width="1" height="1" fill="#ffffff"/>
  <rect x="2" y="4" width="1" height="1" fill="#2a3b8f"/>
  <rect x="5" y="4" width="1" height="1" fill="#2a3b8f"/>
  <rect x="6" y="4" width="1" height="1" fill="#ffffff"/>
  <rect x="3" y="5" width="2" height="1" fill="#95634c"/>
  <rect x="2" y="6" width="4" height="1" fill="#593922"/>
  <rect x="1" y="7" width="1" height="1" fill="#593922"/>
  <rect x="6" y="7" width="1" height="1" fill="#593922"/>
  <rect x="2" y="7" width="4" height="1" fill="#c48a6a"/>
</svg>
`.trim());

// 内置默认 Alex 经典像素面孔
const ALEX_SVG_DATA_URL = 'data:image/svg+xml;utf8,' + encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" width="64" height="64" shape-rendering="crispEdges">
  <rect width="8" height="8" fill="#dfaa78"/>
  <rect width="8" height="3" fill="#b25324"/>
  <rect x="0" y="3" width="1" height="1" fill="#b25324"/>
  <rect x="7" y="3" width="1" height="1" fill="#b25324"/>
  <rect x="1" y="4" width="1" height="1" fill="#ffffff"/>
  <rect x="2" y="4" width="1" height="1" fill="#357850"/>
  <rect x="5" y="4" width="1" height="1" fill="#357850"/>
  <rect x="6" y="4" width="1" height="1" fill="#ffffff"/>
  <rect x="3" y="5" width="2" height="1" fill="#d38965"/>
  <rect x="2" y="6" width="4" height="1" fill="#9e4e2b"/>
  <rect x="2" y="7" width="4" height="1" fill="#e7b98d"/>
</svg>
`.trim());

export default {
    props: {
        player: { type: String, required: true },
        size: { type: Number, default: 64 }
    },
    template: `
    <div class="position-relative d-inline-block rounded overflow-hidden flex-shrink-0" 
         :style="{width: size+'px', height: size+'px', background: 'rgba(255,255,255,0.06)'}">
        
        <img 
            :src="currentSrc" 
            :width="size" 
            :height="size"
            @error="handleImgError"
            @load="handleImgLoad"
            :style="{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                imageRendering: 'pixelated',
                opacity: isLoaded ? 1 : 0,
                transition: 'opacity 0.15s ease-in'
            }"
            :alt="player"
        >

        <!-- 加载中占位 -->
        <div v-if="!isLoaded" class="position-absolute top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center text-white-50" 
             :style="{fontSize: (size*0.35)+'px'}">
            <i class="fa-solid fa-spinner fa-spin"></i>
        </div>
    </div>
    `,
    setup(props) {
        const { player, size } = toRefs(props);
        const sourceIndex = ref(0);
        const isLoaded = ref(false);
        const candidateList = ref([]);

        // 默认兜底头像（正版/Alex 由名字稳定决定，避免闪烁）
        const defaultSvg = computed(() => {
            const name = player.value || '';
            const isAlex = (name.charCodeAt(0) + name.length) % 2 === 1;
            return isAlex ? ALEX_SVG_DATA_URL : STEVE_SVG_DATA_URL;
        });

        // 头像解析逻辑统一收敛到服务端 /api/avatar：
        //  - 正版账号由服务端通过 Mojang 官方接口解析真实 UUID 后取头像；
        //  - 第三方账号由服务端通过 LittleSkin 接口取头像（不存在返回 404）；
        //  - 前端不再直连 crafthead/minotar 等源（它们对未知玩家会返回 200 默认 Steve，造成误判与错误缓存）。
        const updateCandidates = (name) => {
            if (!name) {
                candidateList.value = [defaultSvg.value];
                isLoaded.value = true;
                return;
            }
            const cleanName = encodeURIComponent(name);
            const sz = size.value || 64;
            candidateList.value = [
                `/api/avatar?player=${cleanName}&size=${sz}&v=3`,
                defaultSvg.value
            ];
            sourceIndex.value = 0;
            isLoaded.value = false;
        };

        const currentSrc = computed(() => {
            if (!candidateList.value.length) return defaultSvg.value;
            return candidateList.value[sourceIndex.value] || defaultSvg.value;
        });

        let isDisposed = false;
        onUnmounted(() => {
            isDisposed = true;
        });

        const handleImgError = () => {
            if (isDisposed) return;
            if (sourceIndex.value < candidateList.value.length - 1) {
                sourceIndex.value++;
            } else {
                // 如果所有候选源都失败，显示默认兜底
                isLoaded.value = true;
            }
        };

        const handleImgLoad = () => {
            if (isDisposed) return;
            isLoaded.value = true;
        };

        watch(player, (newVal) => {
            if (newVal) {
                updateCandidates(newVal);
            } else {
                candidateList.value = [defaultSvg.value];
                isLoaded.value = true;
            }
        }, { immediate: true });

        watch(size, () => {
            if (player.value) {
                updateCandidates(player.value);
            }
        });

        return {
            currentSrc,
            isLoaded,
            handleImgError,
            handleImgLoad
        };
    }
};
