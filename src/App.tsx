import { useMemo, useState } from 'react';
import { Activity, ChevronDown, CircleHelp, Headphones, Layers3, Minus, Music2, Pause, Play, Plus, RotateCcw, Settings2, SlidersHorizontal, Volume2, X } from 'lucide-react';
import './index.css';

type Note = { id: number; label: string; x: number; y: number; bars: number; color: string; };
const palette = ['#b7ef70', '#7bd9bd', '#a99bff', '#f2bd72', '#7dc8f5'];
const initialNotes: Note[] = [
  { id: 1, label: 'A1', x: 73, y: 29, bars: 2, color: palette[0] },
  { id: 2, label: 'B1', x: 79, y: 48, bars: 1, color: palette[1] },
  { id: 3, label: 'C1', x: 73, y: 69, bars: 4, color: palette[2] },
  { id: 4, label: 'D1', x: 88, y: 39, bars: 2, color: palette[3] },
];

function App() {
  const [notes, setNotes] = useState(initialNotes);
  const [selected, setSelected] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [rootBars, setRootBars] = useState(4);
  const [bpm, setBpm] = useState(118);
  const [showSettings, setShowSettings] = useState(false);
  const active = notes.find(n => n.id === selected);
  const addNote = () => {
    const id = Math.max(0, ...notes.map(n => n.id)) + 1;
    const angle = (id * 49) * Math.PI / 180;
    setNotes([...notes, { id, label: String.fromCharCode(64 + ((id - 1) % 26) + 1) + '1', x: 76 + Math.cos(angle) * 12, y: 49 + Math.sin(angle) * 25, bars: 2, color: palette[(id - 1) % palette.length] }]);
    setSelected(id);
  };
  const updateBars = (id: number, bars: number) => setNotes(ns => ns.map(n => n.id === id ? { ...n, bars } : n));
  const removeNote = (id: number) => { setNotes(ns => ns.filter(n => n.id !== id)); setSelected(null); };
  const connections = useMemo(() => notes.map(n => ({ ...n, cx: 50 + (n.x - 50) * .48, cy: 50 + (n.y - 50) * .48 })), [notes]);

  return <main className="app-shell">
    <header className="topbar">
      <a className="brand" href="#" aria-label="Loopform home"><span className="brand-mark"><span/><span/><span/></span><span>loopform</span><small>STUDIO</small></a>
      <div className="project-switch"><span className="live-dot"/><span>Untitled session</span><ChevronDown size={14}/></div>
      <div className="top-actions"><span className="save-state">● All changes saved</span><button className="icon-button" onClick={() => setShowSettings(!showSettings)} aria-label="Settings"><Settings2 size={17}/></button><button className="avatar">M</button></div>
    </header>
    <section className="workspace">
      <aside className="intro">
        <div className="eyebrow"><span/> MIDI LOOP ENVIRONMENT <span className="eyebrow-line"/></div>
        <h1>Make a loop.<br/><em>Let it grow.</em></h1>
        <p>Start with a phrase. Branch out with notes. Every note can become its own loop, with a rhythm and duration of its own.</p>
        <div className="quick-stats"><div><span className="stat-label">TEMPO</span><strong>{bpm} <small>BPM</small></strong></div><div><span className="stat-label">ROOT LOOP</span><strong>{rootBars} <small>BARS</small></strong></div><div><span className="stat-label">BRANCHES</span><strong>{notes.length.toString().padStart(2,'0')}</strong></div></div>
      </aside>
      <section className="canvas-panel">
        <div className="canvas-head"><div><span className="canvas-kicker">ARRANGEMENT MAP</span><h2>Your musical ecosystem</h2></div><div className="canvas-tools"><span className="zoom-label">100%</span><button className="icon-button" aria-label="Reset view"><RotateCcw size={15}/></button><button className="icon-button" onClick={() => setShowSettings(!showSettings)} aria-label="Canvas settings"><SlidersHorizontal size={15}/></button></div></div>
        <div className="graph-wrap">
          <div className="graph-grid"/>
          <svg className="links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {connections.map(n => <g key={n.id}><path d={`M 50 50 Q ${n.cx} ${n.cy} ${n.x} ${n.y}`} stroke={n.color} strokeOpacity=".55" strokeWidth=".22" fill="none" strokeDasharray="1.1 1.2"/><circle cx={n.cx} cy={n.cy} r=".55" fill={n.color}/></g>)}
          </svg>
          <div className="root-node" role="button" tabIndex={0} onClick={() => setSelected(null)} onKeyDown={e => e.key === 'Enter' && setSelected(null)}>
            <div className="gear-ring"><div className="gear-inner"><span className="root-bars">{rootBars}</span><span className="root-unit">BARS</span></div></div>
            <span className="node-caption root-caption">MAIN LOOP <b>01</b></span>
            <span className="root-subcaption">Full arrangement</span>
          </div>
          {notes.map((n, i) => <button key={n.id} className={`branch-node branch-${i % 5} ${selected === n.id ? 'selected' : ''}`} style={{ left: n.x + '%', top: n.y + '%', '--node-color': n.color } as React.CSSProperties} onClick={() => setSelected(n.id)} aria-label={`Select note ${n.label}, ${n.bars} bars`}>
            <span className="branch-orbit"><span className="branch-core"/><span className="orbit-dot"/></span><span className="branch-label">{n.label}</span><span className="branch-duration">{n.bars} {n.bars === 1 ? 'BAR' : 'BARS'}</span>
          </button>)}
          <div className="graph-legend"><span><i className="legend-root"/> Root loop</span><span><i className="legend-branch"/> Note loop</span><span><i className="legend-link"/> Branch connection</span></div>
          <div className="canvas-hint"><span className="hint-key">↗</span> Select a note loop to edit its duration</div>
        </div>
        <div className="canvas-foot"><div className="foot-note"><span className="pulse-dot"/> SESSION READY <span className="foot-divider"/> {notes.length} ACTIVE NOTE LOOPS</div><button className="add-button" onClick={addNote}><Plus size={16}/> Add a note loop</button></div>
      </section>
      <aside className="side-panel">
        {active ? <>
          <div className="panel-top"><div><span className="canvas-kicker">NOTE LOOP / {String(active.id).padStart(2,'0')}</span><h3>{active.label} <span className="selected-dot" style={{background:active.color}}/></h3></div><button className="icon-button" onClick={() => setSelected(null)} aria-label="Close note settings"><X size={16}/></button></div>
          <p className="panel-copy">This note has its own independent loop cycle.</p>
          <div className="control-block"><label>LOOP DURATION</label><div className="duration-value"><strong>{active.bars}</strong><span>{active.bars === 1 ? 'bar' : 'bars'}</span></div><input aria-label="Loop duration in bars" type="range" min="1" max="16" value={active.bars} onChange={e => updateBars(active.id, Number(e.target.value))}/><div className="range-labels"><span>1 BAR</span><span>16 BARS</span></div><div className="stepper"><button onClick={() => updateBars(active.id, Math.max(1,active.bars-1))} aria-label="Decrease duration"><Minus size={14}/></button><span>{active.bars} / 16</span><button onClick={() => updateBars(active.id, Math.min(16,active.bars+1))} aria-label="Increase duration"><Plus size={14}/></button></div></div>
          <div className="control-block"><label>LOOP IDENTITY</label><div className="identity-row"><span className="identity-swatch" style={{background:active.color}}/><span>{active.label} · MIDI note</span></div></div>
          <button className="remove-button" onClick={() => removeNote(active.id)}>Remove note loop</button>
        </> : <>
          <div className="panel-top"><div><span className="canvas-kicker">LOOP INSPECTOR</span><h3>Main loop</h3></div><span className="root-tag">ROOT</span></div>
          <p className="panel-copy">The central phrase everything branches from. Set its length, then add note loops around it.</p>
          <div className="control-block"><label>ROOT DURATION</label><div className="duration-value"><strong>{rootBars}</strong><span>{rootBars === 1 ? 'bar' : 'bars'}</span></div><input aria-label="Root loop duration in bars" type="range" min="1" max="16" value={rootBars} onChange={e => setRootBars(Number(e.target.value))}/><div className="range-labels"><span>1 BAR</span><span>16 BARS</span></div></div>
          <div className="control-block"><label>SESSION TEMPO</label><div className="tempo-control"><button onClick={() => setBpm(Math.max(40,bpm-1))}><Minus size={14}/></button><strong>{bpm}</strong><span>BPM</span><button onClick={() => setBpm(Math.min(240,bpm+1))}><Plus size={14}/></button></div></div>
          <div className="inspector-tip"><Music2 size={17}/><p><b>Build outward.</b><br/>Each note loop can run for a different number of bars, independent of the main loop.</p></div>
        </>}
        <div className="panel-bottom"><div className="help-link"><CircleHelp size={15}/> How looping works</div><div className="version">LOOPFORM · PROTOTYPE 01</div></div>
      </aside>
    </section>
    <footer className="transport"><div className="transport-left"><span className="transport-label">TRANSPORT</span><button className={`play-button ${playing?'is-playing':''}`} onClick={() => setPlaying(!playing)} aria-label={playing?'Pause':'Play'}>{playing?<Pause size={17} fill="currentColor"/>:<Play size={17} fill="currentColor"/>}</button><span className="transport-time">{playing?'PLAYING':'STOPPED'}</span><span className="transport-divider"/></div><div className="timeline"><span>1</span><i/><span>2</span><i/><span>3</span><i/><span>4</span><i/><span>1</span></div><div className="transport-right"><Volume2 size={16}/><div className="volume-track"><span/></div><span className="output-label">MIDI OUT</span></div></footer>
    {showSettings && <div className="settings-popover"><div><b>Canvas settings</b><button onClick={() => setShowSettings(false)}><X size={14}/></button></div><p>Arrangement view · Free positioning</p><p>Snap grid · 1 bar</p></div>}
  </main>;
}
export default App;
