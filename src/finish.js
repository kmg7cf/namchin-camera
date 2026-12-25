// 저장할 때 한 번 입히는 마무리. 얼굴 밝기를 맞추고, 원하면 예전 아이폰 같은 색으로 바꾼다.
// 피부를 뭉개거나 얼굴 모양을 바꾸지는 않는다.
export function finish(ctx, w, h, { gamma = 1, classic = true }) {
  if (gamma === 1 && !classic) return;
  const curve = (gain, lift) => Uint8ClampedArray.from({ length: 256 }, (_, i) => {
    let v = (i / 255) ** gamma;
    if (classic) {
      v = v + 0.10 * (v - 0.5) * 4 * v * (1 - v);      // 가운데 톤에만 약한 대비
      v = v > 0.8 ? 0.8 + (v - 0.8) * 0.93 : v;         // 하이라이트를 부드럽게
      v = lift + v * (1 - lift);
      v *= gain;
    }
    return v * 255 + 0.5;
  });
  const R = curve(1.025, 0.012), G = curve(1.0, 0.012), B = curve(0.955, 0.018);
  const band = 512, sat = classic ? 0.94 : 1;
  for (let y = 0; y < h; y += band) {
    const im = ctx.getImageData(0, y, w, Math.min(band, h - y)), d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = R[d[i]], g = G[d[i + 1]], b = B[d[i + 2]], l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      d[i] = l + (r - l) * sat; d[i + 1] = l + (g - l) * sat; d[i + 2] = l + (b - l) * sat;
    }
    ctx.putImageData(im, 0, y);
  }
}
