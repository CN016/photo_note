<script setup lang="ts">
defineProps<{
  visible: boolean
  message: string
}>()
</script>

<template>
  <Teleport to="body">
    <Transition name="heart-burst">
      <div v-if="visible" class="heart-burst-layer" role="status" aria-live="polite">
        <div class="heart-burst-card">
          <span class="heart-burst-art" aria-hidden="true">
            <span class="heart-shape heart-shape-main" />
            <span class="heart-shape heart-shape-one" />
            <span class="heart-shape heart-shape-two" />
            <span class="heart-shape heart-shape-three" />
          </span>
          <p>{{ message }}</p>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.heart-burst-layer {
  position: fixed;
  z-index: 3000;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  pointer-events: none;
}
.heart-burst-card {
  display: grid;
  min-width: 128px;
  justify-items: center;
  gap: 6px;
  padding: 18px 24px 16px;
  border: 1px solid rgb(255 255 255 / 72%);
  border-radius: 26px;
  background: rgb(255 250 253 / 94%);
  box-shadow: 0 2px 8px rgb(110 64 92 / 10%), 0 24px 64px rgb(110 64 92 / 22%);
  color: #4a2238;
  -webkit-backdrop-filter: blur(22px) saturate(150%);
  backdrop-filter: blur(22px) saturate(150%);
}
.heart-burst-card p { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
.heart-burst-art { position: relative; display: grid; width: 86px; height: 72px; place-items: center; }
.heart-shape { position: absolute; display: block; width: 24px; height: 24px; border-radius: 5px; background: #ff7599; transform: rotate(-45deg); }
.heart-shape::before,
.heart-shape::after { position: absolute; width: 24px; height: 24px; border-radius: 50%; background: inherit; content: ''; }
.heart-shape::before { top: -12px; left: 0; }
.heart-shape::after { top: 0; left: 12px; }
.heart-shape-main { width: 36px; height: 36px; border-radius: 7px; background: #f65f88; box-shadow: 0 8px 20px rgb(246 95 136 / 32%); animation: heart-beat .72s cubic-bezier(.22, 1, .36, 1); }
.heart-shape-main::before,
.heart-shape-main::after { width: 36px; height: 36px; }
.heart-shape-main::before { top: -18px; }
.heart-shape-main::after { left: 18px; }
.heart-shape-one { width: 18px; height: 18px; margin: -27px 0 0 -34px; background: #ff9bb5; animation: heart-float-one .9s cubic-bezier(.22, 1, .36, 1) both; }
.heart-shape-one::before,
.heart-shape-one::after { width: 18px; height: 18px; }
.heart-shape-one::before { top: -9px; }
.heart-shape-one::after { left: 9px; }
.heart-shape-two { width: 15px; height: 15px; margin: -24px -38px 0 0; background: #ffb2c6; animation: heart-float-two .95s cubic-bezier(.22, 1, .36, 1) .06s both; }
.heart-shape-two::before,
.heart-shape-two::after { width: 15px; height: 15px; }
.heart-shape-two::before { top: -7.5px; }
.heart-shape-two::after { left: 7.5px; }
.heart-shape-three { width: 12px; height: 12px; margin: 22px -32px 0 0; background: #ff93af; animation: heart-float-three .85s cubic-bezier(.22, 1, .36, 1) .1s both; }
.heart-shape-three::before,
.heart-shape-three::after { width: 12px; height: 12px; }
.heart-shape-three::before { top: -6px; }
.heart-shape-three::after { left: 6px; }
.heart-burst-enter-active { transition: opacity .18s ease; }
.heart-burst-leave-active { transition: opacity .36s ease; }
.heart-burst-enter-from,
.heart-burst-leave-to { opacity: 0; }
.heart-burst-enter-active .heart-burst-card { animation: heart-card-in .3s cubic-bezier(.22, 1, .36, 1); }
.heart-burst-leave-active .heart-burst-card { transform: scale(.94); opacity: 0; transition: transform .3s ease, opacity .3s ease; }
@keyframes heart-beat {
  0% { transform: rotate(-45deg) scale(.55); }
  48% { transform: rotate(-45deg) scale(1.16); }
  100% { transform: rotate(-45deg) scale(1); }
}
@keyframes heart-card-in {
  from { opacity: 0; transform: translateY(10px) scale(.86); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes heart-float-one { from { opacity: 0; transform: translate(0, 0) rotate(-45deg) scale(.6); } to { opacity: 1; transform: translate(-8px, -12px) rotate(-45deg) scale(1); } }
@keyframes heart-float-two { from { opacity: 0; transform: translate(0, 0) rotate(-45deg) scale(.6); } to { opacity: 1; transform: translate(9px, -10px) rotate(-45deg) scale(1); } }
@keyframes heart-float-three { from { opacity: 0; transform: translate(0, 0) rotate(-45deg) scale(.5); } to { opacity: 1; transform: translate(10px, 10px) rotate(-45deg) scale(1); } }
@media (prefers-reduced-motion: reduce) {
  .heart-shape-main, .heart-shape-one, .heart-shape-two, .heart-shape-three { animation: none; }
}
</style>
