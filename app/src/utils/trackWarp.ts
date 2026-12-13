/**
 * 跑步轨迹变形：把地图里写死的路径「揉」一下再发出去。
 *
 * 三条线一起用，避免每次上传的轨迹都是同一个多边形：
 *   1. 刚体部分：整体平移（几十米内）、旋转（几度）、各向缩放，
 *      让轨迹不再和底图路径逐点重合；
 *   2. 拉伸：经纬两个方向用不同的系数（stretchX / stretchY），
 *      多边形被拉长压扁，形状签名和原图对不上；
 *   3. 低频形变：沿路径弧长叠几条整数频率的正弦，相当于把跑道慢慢扭了一下。
 *      频率取整数，闭合路径在首尾处仍然连续，不会出现断口。
 * 再叠加逐点的高频抖动（由调用方按米转换成经纬度）。
 *
 * 所有随机都走同一个种子，便于复现和测试。
 */

export type LngLat = [number, number];

export interface TrackWarpOptions {
  /** 随机种子；不传则每次随机 */
  seed?: number;
  /** 整体旋转角度（度，逆时针为正） */
  rotateDeg?: number;
  /** 等比缩放 */
  scale?: number;
  /** 经向拉伸系数（1 = 不变） */
  stretchX?: number;
  /** 纬向拉伸系数（1 = 不变） */
  stretchY?: number;
  /** 整体平移，米；正东 / 正北为正 */
  shiftMeters?: { east: number; north: number };
  /** 低频形变的幅度（米） */
  smoothAmplitudeMeters?: number;
  /** 低频形变叠加的正弦条数（1~3） */
  harmonicCount?: number;
}

export interface ResolvedWarpOptions extends Required<Omit<TrackWarpOptions, 'seed'>> {
  seed: number;
}

const METERS_PER_DEG_LAT = 111320;
const RAD = Math.PI / 180;

export const metersPerDegLng = (lat: number): number =>
  Math.max(1, METERS_PER_DEG_LAT * Math.cos(lat * RAD));

/** mulberry32：小、快、可复现 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (rng: () => number, min: number, max: number): number =>
  min + (max - min) * rng();

/**
 * 每次跑步的随机参数。
 * 幅度按「真实跑者」的偏差来定：轨迹整体偏出几十米、形状有百分之几的差异，
 * 落在上游「同一路线重复提交」的判定之外，又不至于一眼假。
 */
export function randomWarpOptions(seed?: number): ResolvedWarpOptions {
  const realSeed = seed ?? Math.floor(Math.random() * 0xffffffff);
  const rng = createSeededRng(realSeed);

  const rotateDeg = between(rng, -6, 6);
  const scale = between(rng, 0.97, 1.03);
  const stretchX = between(rng, 0.94, 1.06);
  const stretchY = between(rng, 0.94, 1.06);
  const shiftRadius = between(rng, 0, 30);
  const shiftAngle = rng() * Math.PI * 2;
  const smoothAmplitudeMeters = between(rng, 0.8, 3.2);
  const harmonicCount = 1 + Math.floor(rng() * 3);

  return {
    seed: realSeed,
    rotateDeg,
    scale,
    stretchX,
    stretchY,
    shiftMeters: {
      east: Math.cos(shiftAngle) * shiftRadius,
      north: Math.sin(shiftAngle) * shiftRadius,
    },
    smoothAmplitudeMeters,
    harmonicCount,
  };
}

/**
 * 对闭合多边形做变形。入参和出参都是 [lng, lat] 数组，
 * 点数与顺序不变，首尾保持闭合。
 */
export function warpPolygon(
  coords: LngLat[],
  options?: TrackWarpOptions,
): { points: LngLat[]; options: ResolvedWarpOptions } {
  const opts: ResolvedWarpOptions = {
    ...randomWarpOptions(options?.seed),
    ...(options || {}),
  } as ResolvedWarpOptions;

  const n = coords.length;
  if (n < 3) return { points: coords.map((p) => [p[0], p[1]] as LngLat), options: opts };

  const rng = createSeededRng(opts.seed ^ 0x9e3779b9);

  // 以质心为原点换算成米，变形后再换算回去，避免经纬度各向异性带来的错觉
  const centerLng = coords.reduce((sum, p) => sum + p[0], 0) / n;
  const centerLat = coords.reduce((sum, p) => sum + p[1], 0) / n;
  const mPerLng = metersPerDegLng(centerLat);
  const mPerLat = METERS_PER_DEG_LAT;

  const local = coords.map(([lng, lat]) => ({
    x: (lng - centerLng) * mPerLng,
    y: (lat - centerLat) * mPerLat,
  }));

  // 低频形变：整数频率的正弦叠加，闭合处连续
  const harmonics = Array.from({ length: Math.max(1, Math.min(3, opts.harmonicCount)) }, (_, i) => ({
    freq: i + 1,
    phaseX: rng() * Math.PI * 2,
    phaseY: rng() * Math.PI * 2,
    weight: 1 / (i + 1),
  }));
  const weightSum = harmonics.reduce((sum, h) => sum + h.weight, 0);
  const amp = opts.smoothAmplitudeMeters;

  const rot = opts.rotateDeg * RAD;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);

  const points = local.map(({ x, y }, index) => {
    const t = index / n;

    let dx = 0;
    let dy = 0;
    for (const h of harmonics) {
      const angle = 2 * Math.PI * h.freq * t;
      dx += Math.sin(angle + h.phaseX) * h.weight;
      dy += Math.cos(angle + h.phaseY) * h.weight;
    }
    dx = (dx / weightSum) * amp;
    dy = (dy / weightSum) * amp;

    const warpedX = x + dx;
    const warpedY = y + dy;

    // 拉伸（各向异性）→ 等比缩放 → 旋转
    const sx = warpedX * opts.stretchX * opts.scale;
    const sy = warpedY * opts.stretchY * opts.scale;

    const rx = sx * cosR - sy * sinR + opts.shiftMeters.east;
    const ry = sx * sinR + sy * cosR + opts.shiftMeters.north;

    return [centerLng + rx / mPerLng, centerLat + ry / mPerLat] as LngLat;
  });

  return { points, options: opts };
}

/** 米 → 经纬度偏移，供逐点抖动使用 */
export function jitterOffsetDegrees(lat: number, meters: number): { dLng: number; dLat: number } {
  return {
    dLng: meters / metersPerDegLng(lat),
    dLat: meters / METERS_PER_DEG_LAT,
  };
}

/**
 * 随机起点：在闭合环上挑一个位置（段索引 + 段内比例），
 * 保证每次跑步的起点不落在同一个里程碑上。
 */
export function pickLoopStart(
  segmentLengths: number[],
  rng: () => number = Math.random,
): { index: number; offset: number } {
  if (segmentLengths.length === 0) return { index: 0, offset: 0 };
  const index = Math.floor(rng() * segmentLengths.length) % segmentLengths.length;
  const length = segmentLengths[index] || 0;
  return { index, offset: rng() * Math.max(1, length * 0.7) };
}
