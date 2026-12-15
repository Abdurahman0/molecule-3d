/** Target transform of the model, driven by hand gestures (mouse/touch use OrbitControls on the camera). */
export const view = { rotX: 0, rotY: 0, zoom: 1, panX: 0, panY: 0 }

export function resetView() {
  Object.assign(view, { rotX: 0, rotY: 0, zoom: 1, panX: 0, panY: 0 })
}

export function rotateBy(dx: number, dy: number) {
  view.rotY += dx * 6
  view.rotX = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, view.rotX + dy * 6))
}

export function zoomBy(f: number) {
  view.zoom = Math.max(0.35, Math.min(3, view.zoom * f))
}

export function panBy(dx: number, dy: number) {
  view.panX = Math.max(-6, Math.min(6, view.panX + dx * 14))
  view.panY = Math.max(-4, Math.min(4, view.panY - dy * 14))
}
