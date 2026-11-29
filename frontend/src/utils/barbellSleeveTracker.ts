/**
 * On-Device Barbell Sleeve / Endcap Optical Template Tracker
 * Uses Zero-Mean Normalized Cross-Correlation (ZNCC) over a fused Luminance + Edge-Gradient
 * feature map with velocity prediction, drift-proof 85% original-template pinning, and
 * parabolic sub-pixel refinement for millimeter-grade bar path tracking on iPhone.
 */

export interface SleeveTrackPoint {
  x: number; // normalized [0..1]
  y: number; // normalized [0..1]
  confidence: number;
}

export class BarbellSleeveTracker {
  private readonly width: number;
  private readonly height: number;
  private readonly radius: number;
  private readonly patchSide: number;
  private readonly patchLen: number;

  private refTemplate: Float32Array | null = null;
  private adaptiveTemplate: Float32Array | null = null;
  private featureBuf: Float32Array;
  private lumBuf: Float32Array;

  private anchorX: number;
  private anchorY: number;
  private curX: number;
  private curY: number;
  private vx = 0;
  private vy = 0;
  private lostFrames = 0;

  constructor(
    width: number,
    height: number,
    normAnchorX: number,
    normAnchorY: number,
    plateNormHeight: number | null
  ) {
    this.width = width;
    this.height = height;
    const platePx = plateNormHeight ? plateNormHeight * height : height * 0.16;
    // Sleeve endcap patch radius: typically 8..13px on a 640px frame
    this.radius = Math.max(8, Math.min(13, Math.round(platePx * 0.11)));
    this.patchSide = 2 * this.radius + 1;
    this.patchLen = this.patchSide * this.patchSide;

    this.featureBuf = new Float32Array(width * height);
    this.lumBuf = new Float32Array(width * height);

    const margin = this.radius + 3;
    this.anchorX = Math.max(margin, Math.min(width - 1 - margin, normAnchorX * width));
    this.anchorY = Math.max(margin, Math.min(height - 1 - margin, normAnchorY * height));
    this.curX = this.anchorX;
    this.curY = this.anchorY;
  }

  private computeFeatureMap(ctx: CanvasRenderingContext2D): void {
    const img = ctx.getImageData(0, 0, this.width, this.height).data;
    const w = this.width;
    const h = this.height;
    const lum = this.lumBuf;
    const feat = this.featureBuf;

    for (let i = 0, p = 0; i < lum.length; i += 1, p += 4) {
      lum[i] = 0.299 * img[p] + 0.587 * img[p + 1] + 0.114 * img[p + 2];
    }

    // Fuse luminance + Sobel edge magnitude so circular collar/endcap rim stays locked under glare
    for (let y = 1; y < h - 1; y += 1) {
      const row = y * w;
      for (let x = 1; x < w - 1; x += 1) {
        const idx = row + x;
        const gx = lum[idx + 1] - lum[idx - 1];
        const gy = lum[idx + w] - lum[idx - w];
        const grad = Math.hypot(gx, gy);
        feat[idx] = 0.62 * lum[idx] + 0.38 * grad;
      }
    }
  }

  private extractNormalizedPatch(cx: number, cy: number, out: Float32Array): boolean {
    const r = this.radius;
    const w = this.width;
    const feat = this.featureBuf;
    const x0 = Math.round(cx) - r;
    const y0 = Math.round(cy) - r;
    if (x0 < 1 || y0 < 1 || x0 + this.patchSide >= w - 1 || y0 + this.patchSide >= this.height - 1) {
      return false;
    }

    let sum = 0;
    let k = 0;
    for (let dy = 0; dy < this.patchSide; dy += 1) {
      let rowIdx = (y0 + dy) * w + x0;
      for (let dx = 0; dx < this.patchSide; dx += 1) {
        const v = feat[rowIdx++];
        out[k++] = v;
        sum += v;
      }
    }

    const mean = sum / this.patchLen;
    let normSq = 0;
    for (let i = 0; i < this.patchLen; i += 1) {
      const d = out[i] - mean;
      out[i] = d;
      normSq += d * d;
    }

    if (normSq < 1e-4) return false;
    const invNorm = 1 / Math.sqrt(normSq);
    for (let i = 0; i < this.patchLen; i += 1) {
      out[i] *= invNorm;
    }
    return true;
  }

  private znccAt(cx: number, cy: number, tpl: Float32Array): number {
    const r = this.radius;
    const w = this.width;
    const feat = this.featureBuf;
    const x0 = cx - r;
    const y0 = cy - r;
    if (x0 < 1 || y0 < 1 || x0 + this.patchSide >= w - 1 || y0 + this.patchSide >= this.height - 1) {
      return -1;
    }

    let sum = 0;
    let sumSq = 0;
    let dot = 0;
    let k = 0;

    for (let dy = 0; dy < this.patchSide; dy += 1) {
      let rowIdx = (y0 + dy) * w + x0;
      for (let dx = 0; dx < this.patchSide; dx += 1) {
        const v = feat[rowIdx++];
        sum += v;
        sumSq += v * v;
        dot += v * tpl[k++];
      }
    }

    // Since tpl is already zero-mean & unit-norm, dot(v - mean, tpl) === dot(v, tpl)!
    const variance = sumSq - (sum * sum) / this.patchLen;
    if (variance < 1e-3) return -1;
    return dot / Math.sqrt(variance);
  }

  public processFrame(
    ctx: CanvasRenderingContext2D,
    frameIndex: number
  ): SleeveTrackPoint | null {
    this.computeFeatureMap(ctx);

    if (frameIndex === 0 || !this.refTemplate || !this.adaptiveTemplate) {
      const tpl = new Float32Array(this.patchLen);
      if (this.extractNormalizedPatch(this.anchorX, this.anchorY, tpl)) {
        this.refTemplate = tpl;
        this.adaptiveTemplate = new Float32Array(tpl);
      }
      return {
        x: Math.round((this.anchorX / this.width) * 100000) / 100000,
        y: Math.round((this.anchorY / this.height) * 100000) / 100000,
        confidence: 1,
      };
    }

    const tpl = this.adaptiveTemplate;
    const margin = this.radius + 2;
    const predX = Math.max(
      margin,
      Math.min(this.width - 1 - margin, Math.round(this.curX + 0.65 * this.vx))
    );
    const predY = Math.max(
      margin,
      Math.min(this.height - 1 - margin, Math.round(this.curY + 0.65 * this.vy))
    );

    const searchR = Math.round(
      Math.max(18, this.height * (this.lostFrames > 0 ? 0.11 : 0.068))
    );
    // Horizontal bar drift in powerlifting rarely exceeds +-14% of screen width from plumb line
    const searchRx = Math.round(Math.min(searchR, Math.max(16, this.width * 0.085)));

    let bestX = predX;
    let bestY = predY;
    let bestScore = -2;

    const minX = Math.max(margin, predX - searchRx);
    const maxX = Math.min(this.width - 1 - margin, predX + searchRx);
    const minY = Math.max(margin, predY - searchR);
    const maxY = Math.min(this.height - 1 - margin, predY + searchR);

    // 1. Coarse 2px stride search
    for (let cy = minY; cy <= maxY; cy += 2) {
      for (let cx = minX; cx <= maxX; cx += 2) {
        const s = this.znccAt(cx, cy, tpl);
        if (s > bestScore) {
          bestScore = s;
          bestX = cx;
          bestY = cy;
        }
      }
    }

    // Also test against original Frame-0 template if occluded recently
    if (this.lostFrames > 0 && this.refTemplate) {
      for (let cy = minY; cy <= maxY; cy += 3) {
        for (let cx = minX; cx <= maxX; cx += 3) {
          const s = this.znccAt(cx, cy, this.refTemplate);
          if (s > bestScore) {
            bestScore = s;
            bestX = cx;
            bestY = cy;
          }
        }
      }
    }

    // 2. Fine 1px refinement around coarse winner
    let fineX = bestX;
    let fineY = bestY;
    let fineScore = bestScore;
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        const cx = bestX + dx;
        const cy = bestY + dy;
        if (cx < margin || cx > this.width - 1 - margin) continue;
        if (cy < margin || cy > this.height - 1 - margin) continue;
        const s = this.znccAt(cx, cy, tpl);
        if (s > fineScore) {
          fineScore = s;
          fineX = cx;
          fineY = cy;
        }
      }
    }

    // Reject occluded matches so biomechanics cleanly interpolates short rack/spotter passes
    if (fineScore < 0.42) {
      this.lostFrames += 1;
      this.vx *= 0.5;
      this.vy *= 0.5;
      return null;
    }

    // 3. Parabolic sub-pixel refinement (0.1px smoothness)
    const sL = this.znccAt(fineX - 1, fineY, tpl);
    const sR = this.znccAt(fineX + 1, fineY, tpl);
    const sU = this.znccAt(fineX, fineY - 1, tpl);
    const sD = this.znccAt(fineX, fineY + 1, tpl);

    let subDx = 0;
    const denomX = 2 * fineScore - sL - sR;
    if (denomX > 1e-4 && sL > -0.9 && sR > -0.9) {
      subDx = Math.max(-0.5, Math.min(0.5, (0.5 * (sR - sL)) / denomX));
    }

    let subDy = 0;
    const denomY = 2 * fineScore - sU - sD;
    if (denomY > 1e-4 && sU > -0.9 && sD > -0.9) {
      subDy = Math.max(-0.5, Math.min(0.5, (0.5 * (sD - sU)) / denomY));
    }

    const exactX = fineX + subDx;
    const exactY = fineY + subDy;

    this.vx = exactX - this.curX;
    this.vy = exactY - this.curY;
    this.curX = exactX;
    this.curY = exactY;
    this.lostFrames = 0;

    // Drift-proof template update: keep 85% pinned to original barbell endcap!
    if (fineScore >= 0.68 && this.refTemplate) {
      const latest = new Float32Array(this.patchLen);
      if (this.extractNormalizedPatch(exactX, exactY, latest)) {
        let normSq = 0;
        for (let i = 0; i < this.patchLen; i += 1) {
          const blended = 0.85 * this.refTemplate[i] + 0.15 * latest[i];
          this.adaptiveTemplate[i] = blended;
          normSq += blended * blended;
        }
        if (normSq > 1e-5) {
          const inv = 1 / Math.sqrt(normSq);
          for (let i = 0; i < this.patchLen; i += 1) {
            this.adaptiveTemplate[i] *= inv;
          }
        }
      }
    }

    return {
      x: Math.round((exactX / this.width) * 100000) / 100000,
      y: Math.round((exactY / this.height) * 100000) / 100000,
      confidence: Math.round(fineScore * 1000) / 1000,
    };
  }
}
