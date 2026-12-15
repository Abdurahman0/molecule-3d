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
        <p className="small">Press <b>Enable hand control</b>. Your hands appear <b>inside the 3D scene</b> as realistic 3D hands, first-person — like reaching into the scene with your own hands (push your hand toward the screen to reach deeper) — switch to <b>Hologram</b> for the neon skeleton look. No camera video is shown.</p>
        <ul className="gestures">
          <li><span>🤏</span> <b>Pick up</b> — close any two fingers on it (thumb + any finger, or index + middle like scissors) or grab it with your whole hand. Move / turn your hand to carry &amp; rotate it.</li>
          <li><span>🖐</span> <b>Put down</b> — open your fingers: it stays where you let go (or floats back: <i>⤺ Float back</i>).</li>
          <li><span>💨</span> <b>Throw / flick</b> — let go while moving: it keeps flying, slows down and settles.</li>
          <li><span>☝️</span> <b>Spin</b> — swipe across it with a fingertip; <b>poke</b> an atom and the molecule wobbles on its bonds.</li>
          <li><span>🤲</span> <b>Two hands</b> — hold with both and turn like a steering wheel; pull apart / push together to resize. Grab with the other hand to pass it over.</li>
          <li><span>🧲</span> <b>Stretch a bond</b> — hold the molecule with one hand, pinch an atom with the other and pull; it springs back (chemistry stays correct).</li>
          <li><span>ℹ️</span> <b>Atom info</b> — pinch an atom or point at it for a moment.</li>
          <li><span>👇</span> <b>Tap the floor</b> (the grid that appears under it) to reset · <b>👏 Clap</b> to rebuild · <b>🖐 hold palm</b> 1 s pause, 2.5 s reset.</li>
        </ul>
        <p className="muted small">The model and your hand glow yellow when touching and pink while grabbing. The camera starts only when you enable it, and runs entirely in your browser — no video leaves your device.</p>
        <button className="btn primary" onClick={onClose}>Let’s build!</button>
      </div>
    </div>
  )
}
