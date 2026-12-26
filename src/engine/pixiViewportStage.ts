/**
 * PixiJS v8 GPU-Accelerated Interactive Viewport Stage.
 * Renders the WebGL2 color-graded canvas texture inside a hardware-accelerated PixiJS stage
 * with crisp Rule-of-Thirds crop grid overlay and smooth transform updates.
 */

import { Application, CanvasSource, Container, Graphics, Sprite, Texture } from 'pixi.js';

export class PixiViewportStage {
  private app: Application;
  private root: Container;
  private photoSprite: Sprite;
  private gridOverlay: Graphics;
  private ready = false;
  private canvasSource: CanvasSource | null = null;

  constructor() {
    this.app = new Application();
    this.root = new Container();
    this.photoSprite = new Sprite();
    this.gridOverlay = new Graphics();
  }

  async init(containerEl: HTMLElement): Promise<void> {
    await this.app.init({
      resizeTo: containerEl,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: 'webgl',
    });
    containerEl.innerHTML = '';
    containerEl.appendChild(this.app.canvas as HTMLCanvasElement);
    this.app.stage.addChild(this.root);
    this.root.addChild(this.photoSprite);
    this.root.addChild(this.gridOverlay);
    this.ready = true;
  }

  updateFromWebGLCanvas(
    glCanvas: HTMLCanvasElement,
    zoom: number,
    panX: number,
    panY: number,
    showCropGrid: boolean
  ): { displayX: number; displayY: number; displayW: number; displayH: number } | null {
    if (!this.ready || glCanvas.width <= 1 || glCanvas.height <= 1) return null;

    if (!this.canvasSource || this.canvasSource.resource !== glCanvas) {
      this.canvasSource = new CanvasSource({ resource: glCanvas });
      this.photoSprite.texture = new Texture({ source: this.canvasSource });
    } else {
      this.canvasSource.update();
    }

    const vw = this.app.screen.width;
    const vh = this.app.screen.height;
    const pad = 28;
    const availW = Math.max(64, vw - pad * 2);
    const availH = Math.max(64, vh - pad * 2);

    const fitScale = Math.min(availW / glCanvas.width, availH / glCanvas.height);
    const totalScale = fitScale * zoom;
    const displayW = glCanvas.width * totalScale;
    const displayH = glCanvas.height * totalScale;
    const displayX = (vw - displayW) * 0.5 + panX;
    const displayY = (vh - displayH) * 0.5 + panY;

    this.photoSprite.x = displayX;
    this.photoSprite.y = displayY;
    this.photoSprite.width = displayW;
    this.photoSprite.height = displayH;

    // Crisp PixiJS vector Rule-of-Thirds crop overlay when cropMode is active
    this.gridOverlay.clear();
    if (showCropGrid) {
      this.gridOverlay.rect(displayX, displayY, displayW, displayH).stroke({
        width: 1.5,
        color: 0xffffff,
        alpha: 0.9,
      });
      for (let i = 1; i <= 2; i++) {
        const gx = displayX + (displayW * i) / 3;
        const gy = displayY + (displayH * i) / 3;
        this.gridOverlay
          .moveTo(gx, displayY)
          .lineTo(gx, displayY + displayH)
          .moveTo(displayX, gy)
          .lineTo(displayX + displayW, gy)
          .stroke({ width: 1, color: 0xffffff, alpha: 0.55 });
      }
    }

    return { displayX, displayY, displayW, displayH };
  }

  destroy(): void {
    if (this.ready) {
      this.ready = false;
      this.app.destroy(true, { children: true, texture: true });
    }
  }
}
