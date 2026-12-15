export function HelpOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div className="help-backdrop" onClick={onClose}>
      <div className="help" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="How to use">
        <h2>How to use</h2>
        <ol>
          <li><b>Type or speak</b> an element (<i>carbon</i>, <i>Na</i>, <i>gold</i>) or a compound (<i>water</i>, <i>H2O</i>, <i>NH3</i>, <i>benzene</i>). Press 🎙 and say it in English — e.g. “methane” or “H two O”.</li>
          <li><b>Element</b> → watch the nucleus assemble (red protons, grey neutrons), then electrons fly into their Bohr shells.</li>
          <li><b>Compound</b> → atoms fly in, bonds form, and it settles into its real 3D (VSEPR) shape. The card shows the Lewis structure, bond angles and polarity.</li>
          <li><b>Mouse / touch</b>: drag = rotate, scroll / pinch = zoom, right-drag / two-finger drag = pan.</li>
        </ol>
        <h3>✋ Hand control (webcam)</h3>
        <ul className="gestures">
          <li><span>🤏</span> Pinch &amp; drag (one hand) — rotate</li>
          <li><span>🤏🤏</span> Pinch with both hands, spread / close — zoom</li>
          <li><span>✊</span> Fist &amp; move — grab and move the model</li>
          <li><span>🖐</span> Open palm, hold 1 s — pause / resume · hold 2.5 s — reset view</li>
        </ul>
        <p className="muted small">The camera only starts when you press “Hand control” and runs entirely in your browser — no video leaves your device.</p>
        <button className="btn primary" onClick={onClose}>Let’s build!</button>
      </div>
    </div>
  )
}
