import React, { useState, useEffect } from 'react';
import {
  Activity,
  Terminal,
  Cpu,
  Layers,
  BarChart3,
  Settings,
  Plus,
  Search,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Play,
  RefreshCw,
  Trash2,
  Edit3,
  Sliders,
  Shield,
  Zap,
  Radio,
  FileText,
  Download,
  Upload,
  Check
} from 'lucide-react';

interface Task {
  id: string;
  title: string;
  description: string;
  status: 'initiated' | 'entangled' | 'synthesized' | 'stabilized';
  priority: 'low' | 'medium' | 'high' | 'critical';
  quantumLoad: number;
  assignedNode: string;
  createdAt: string;
}

interface LogEntry {
  id: string;
  timestamp: string;
  type: 'info' | 'warn' | 'success' | 'quantum';
  message: string;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'matrix' | 'stream' | 'terminal' | 'analytics' | 'settings'>('dashboard');
  
  // Persistent tasks state
  const [tasks, setTasks] = useState<Task[]>(() => {
    const saved = localStorage.getItem('protoqwnsr_tasks');
    if (saved) {
      try { return JSON.parse(saved); } catch (e) { /* fallback */ }
    }
    return [
      {
        id: 'TASK-001',
        title: 'Calibrate Sub-Space Resonance Coils',
        description: 'Ensure harmonic frequency stays within 4.2THz threshold across primary sector.',
        status: 'stabilized',
        priority: 'high',
        quantumLoad: 88,
        assignedNode: 'Node-Alpha',
        createdAt: '2026-12-30 02:15'
      },
      {
        id: 'TASK-002',
        title: 'Entangle Quantum State Buffers',
        description: 'Synchronize dual qubit arrays for zero-latency neural pipeline transmission.',
        status: 'synthesized',
        priority: 'critical',
        quantumLoad: 95,
        assignedNode: 'Node-Omega',
        createdAt: '2026-12-30 02:40'
      },
      {
        id: 'TASK-003',
        title: 'Purge Fragmented Memory Sectors',
        description: 'Garbage collect orphaned neural pathways in sector 7-G.',
        status: 'entangled',
        priority: 'medium',
        quantumLoad: 45,
        assignedNode: 'Node-Beta',
        createdAt: '2026-12-30 03:00'
      },
      {
        id: 'TASK-004',
        title: 'Initialize Core Telemetry Protocol',
        description: 'Deploy real-time diagnostic hooks across secondary auxiliary units.',
        status: 'initiated',
        priority: 'low',
        quantumLoad: 20,
        assignedNode: 'Node-Gamma',
        createdAt: '2026-12-30 03:20'
      }
    ];
  });

  const [logs, setLogs] = useState<LogEntry[]>([
    { id: 'LOG-1', timestamp: '03:30:12', type: 'quantum', message: 'Quantum flux stability verified at 99.4%' },
    { id: 'LOG-2', timestamp: '03:30:45', type: 'success', message: 'Protocol TASK-002 advanced to synthesized state' },
    { id: 'LOG-3', timestamp: '03:31:02', type: 'info', message: 'Node-Alpha telemetry stream re-established' },
    { id: 'LOG-4', timestamp: '03:32:15', type: 'warn', message: 'Sub-routine memory buffer approaching 78% capacity' }
  ]);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterPriority, setFilterPriority] = useState<string>('all');
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);

  // New task form state
  const [formTitle, setFormTitle] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formPriority, setFormPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [formNode, setFormNode] = useState('Node-Alpha');
  const [formLoad, setFormLoad] = useState(50);

  // Terminal state
  const [terminalInput, setTerminalInput] = useState('');
  const [terminalHistory, setTerminalHistory] = useState<string[]>([
    'PROTOQWNSR v3.4.2 [Neural Sub-Kernel]',
    'Type "help" to display available quantum directives.',
    'System status: ONLINE (Secured & Entangled)'
  ]);

  // Save tasks to localStorage
  useEffect(() => {
    localStorage.setItem('protoqwnsr_tasks', JSON.stringify(tasks));
  }, [tasks]);

  // Add log helper
  const addLog = (type: 'info' | 'warn' | 'success' | 'quantum', message: string) => {
    const now = new Date();
    const timeStr = now.toTimeString().split(' ')[0] + '.' + Math.floor(now.getMilliseconds() / 100);
    setLogs(prev => [{ id: `LOG-${Date.now()}`, timestamp: timeStr, type, message }, ...prev.slice(0, 99)]);
  };

  // Handle task creation/update
  const handleSaveTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim()) return;

    if (editingTask) {
      setTasks(prev => prev.map(t => t.id === editingTask.id ? {
        ...t,
        title: formTitle,
        description: formDesc,
        priority: formPriority,
        assignedNode: formNode,
        quantumLoad: Number(formLoad)
      } : t));
      addLog('success', `Protocol task ${editingTask.id} re-calibrated`);
    } else {
      const newTask: Task = {
        id: `TASK-${Math.floor(100 + Math.random() * 900)}`,
        title: formTitle,
        description: formDesc,
        status: 'initiated',
        priority: formPriority,
        quantumLoad: Number(formLoad),
        assignedNode: formNode,
        createdAt: new Date().toISOString().replace('T', ' ').substring(0, 16)
      };
      setTasks(prev => [newTask, ...prev]);
      addLog('quantum', `New protocol initiated: ${newTask.id} - ${newTask.title}`);
    }

    setIsTaskModalOpen(false);
    setEditingTask(null);
    setFormTitle('');
    setFormDesc('');
    setFormPriority('medium');
    setFormLoad(50);
  };

  const handleDeleteTask = (id: string) => {
    setTasks(prev => prev.filter(t => t.id !== id));
    addLog('warn', `Protocol task ${id} purged from matrix`);
  };

  const handleStatusChange = (id: string, newStatus: Task['status']) => {
    setTasks(prev => prev.map(t => t.id === id ? { ...t, status: newStatus } : t));
    addLog('info', `Task ${id} transitioned to state: ${newStatus.toUpperCase()}`);
  };

  // Terminal command processor
  const handleTerminalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = terminalInput.trim();
    if (!cmd) return;

    const newHistory = [...terminalHistory, `> ${cmd}`];
    const lower = cmd.toLowerCase();

    if (lower === 'help') {
      newHistory.push(
        'Available Directives:',
        '  status   - Display core system diagnostics',
        '  matrix   - List active protocol tasks',
        '  sync     - Force quantum state entanglement',
        '  clear    - Flush terminal console buffer',
        '  ping     - Test latency across neural nodes',
        '  reset    - Purge local workspace cache'
      );
    } else if (lower === 'status') {
      newHistory.push(
        '=== SYSTEM DIAGNOSTICS ===',
        'Core Integrity: 99.8% STABLE',
        'Quantum Flux: 4.21 THz',
        `Active Protocols: ${tasks.length}`,
        'Memory Footprint: 248.6 MB / 1024 MB'
      );
    } else if (lower === 'matrix') {
      newHistory.push(`Total protocols in matrix: ${tasks.length}`);
      tasks.forEach(t => newHistory.push(`  [${t.status.toUpperCase()}] ${t.id}: ${t.title} (${t.assignedNode})`));
    } else if (lower === 'sync') {
      newHistory.push('Synchronizing neural nodes across sub-space grid...', 'Entanglement successful. Coherence index: 0.999');
      addLog('quantum', 'Manual quantum state synchronization executed via terminal');
    } else if (lower === 'clear') {
      setTerminalHistory(['PROTOQWNSR v3.4.2 [Neural Sub-Kernel]']);
      setTerminalInput('');
      return;
    } else if (lower === 'ping') {
      newHistory.push('Pinging Node-Alpha... 0.4ms', 'Pinging Node-Omega... 0.8ms', 'All nodes responsive.');
    } else if (lower === 'reset') {
      localStorage.removeItem('protoqwnsr_tasks');
      newHistory.push('Workspace cache purged. Reloading default protocols...');
      window.location.reload();
    } else {
      newHistory.push(`Unknown directive: "${cmd}". Type "help" for syntax.`);
    }

    setTerminalHistory(newHistory);
    setTerminalInput('');
  };

  // Filtered tasks
  const filteredTasks = tasks.filter(t => {
    const matchesSearch = t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          t.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          t.description.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesPriority = filterPriority === 'all' || t.priority === filterPriority;
    return matchesSearch && matchesPriority;
  });

  const stats = {
    total: tasks.length,
    stabilized: tasks.filter(t => t.status === 'stabilized').length,
    synthesized: tasks.filter(t => t.status === 'synthesized').length,
    entangled: tasks.filter(t => t.status === 'entangled').length,
    initiated: tasks.filter(t => t.status === 'initiated').length,
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans relative overflow-hidden">
      {/* Background ambient grid and glow */}
      <div className="absolute inset-0 bg-[linear-gradient(to_right,#1e293b15_1px,transparent_1px),linear-gradient(to_bottom,#1e293b15_1px,transparent_1px)] bg-[size:4rem_4rem] pointer-events-none" />
      <div className="absolute top-0 left-1/4 w-96 h-96 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none animate-pulse-slow" />
      <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none animate-pulse-slow" />

      {/* Top Header */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur-md sticky top-0 z-40 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-cyan-500/20 border border-cyan-400/30">
            <Zap className="w-5 h-5 text-black" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h1 className="font-black text-xl tracking-wider bg-gradient-to-r from-cyan-400 via-teal-300 to-indigo-400 bg-clip-text text-transparent">
                PROTOQWNSR
              </h1>
              <span className="text-xs px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 font-mono">
                v3.4
              </span>
            </div>
            <p className="text-xs text-slate-400 font-mono">Quantum Protocol & Neural Workspace</p>
          </div>
        </div>

        {/* System telemetry ticker */}
        <div className="hidden md:flex items-center space-x-6 bg-slate-950/60 px-4 py-2 rounded-xl border border-slate-800 font-mono text-xs">
          <div className="flex items-center space-x-2">
            <div className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
            <span className="text-slate-400">FLUX:</span>
            <span className="text-emerald-400 font-semibold">4.21 THz</span>
          </div>
          <div className="h-4 w-[1px] bg-slate-800" />
          <div className="flex items-center space-x-2">
            <Radio className="w-3.5 h-3.5 text-cyan-400" />
            <span className="text-slate-400">NODES:</span>
            <span className="text-cyan-300 font-semibold">4 ACTIVE</span>
          </div>
          <div className="h-4 w-[1px] bg-slate-800" />
          <div className="flex items-center space-x-2">
            <Shield className="w-3.5 h-3.5 text-indigo-400" />
            <span className="text-slate-400">STABILITY:</span>
            <span className="text-indigo-300 font-semibold">99.8%</span>
          </div>
        </div>

        <div className="flex items-center space-x-3">
          <button
            onClick={() => {
              setEditingTask(null);
              setFormTitle('');
              setFormDesc('');
              setFormPriority('medium');
              setFormLoad(50);
              setIsTaskModalOpen(true);
            }}
            className="flex items-center space-x-2 bg-gradient-to-r from-cyan-500 to-teal-500 hover:from-cyan-400 hover:to-teal-400 text-black font-bold px-4 py-2 rounded-xl transition shadow-lg shadow-cyan-500/20 text-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Protocol</span>
          </button>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar Navigation */}
        <aside className="w-64 border-r border-slate-800 bg-slate-900/40 backdrop-blur-sm p-4 flex flex-col justify-between z-10 hidden md:flex">
          <nav className="space-y-1.5">
            <div className="px-3 pb-2 text-xs font-mono font-semibold text-slate-500 uppercase tracking-wider">
              Navigation
            </div>
            <button
              onClick={() => setActiveTab('dashboard')}
              className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-sm transition cursor-pointer ${
                activeTab === 'dashboard'
                  ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 shadow-sm'
                  : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              <Activity className="w-4 h-4" />
              <span>Command Dashboard</span>
            </button>

            <button
              onClick={() => setActiveTab('matrix')}
              className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-sm transition cursor-pointer ${
                activeTab === 'matrix'
                  ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 shadow-sm'
                  : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>Protocol Matrix</span>
              <span className="ml-auto text-xs px-2 py-0.5 rounded-full bg-slate-800 font-mono text-cyan-300">
                {tasks.length}
              </span>
            </button>

            <button
              onClick={() => setActiveTab('stream')}
              className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-sm transition cursor-pointer ${
                activeTab === 'stream'
                  ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 shadow-sm'
                  : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              <Radio className="w-4 h-4" />
              <span>Neural Stream</span>
            </button>

            <button
              onClick={() => setActiveTab('terminal')}
              className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-sm transition cursor-pointer ${
                activeTab === 'terminal'
                  ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 shadow-sm'
                  : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              <Terminal className="w-4 h-4" />
              <span>Quantum Terminal</span>
            </button>

            <button
              onClick={() => setActiveTab('analytics')}
              className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-sm transition cursor-pointer ${
                activeTab === 'analytics'
                  ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 shadow-sm'
                  : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span>Metrics & Analytics</span>
            </button>

            <button
              onClick={() => setActiveTab('settings')}
              className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-sm transition cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 shadow-sm'
                  : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              <Settings className="w-4 h-4" />
              <span>Workspace Config</span>
            </button>
          </nav>

          <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-slate-400">STORAGE SYNC</span>
              <span className="text-emerald-400">LOCAL (OK)</span>
            </div>
            <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
              <div className="bg-gradient-to-r from-cyan-500 to-indigo-500 h-full w-[84%]" />
            </div>
            <div className="text-[10px] text-slate-500 font-mono">Auto-persistence active</div>
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 flex flex-col overflow-y-auto">
          {/* Mobile Navigation bar */}
          <div className="flex md:hidden border-b border-slate-800 bg-slate-900 px-4 py-2 overflow-x-auto space-x-2">
            {[
              { id: 'dashboard', label: 'Dashboard', icon: Activity },
              { id: 'matrix', label: 'Matrix', icon: Layers },
              { id: 'stream', label: 'Stream', icon: Radio },
              { id: 'terminal', label: 'Terminal', icon: Terminal },
              { id: 'analytics', label: 'Analytics', icon: BarChart3 },
              { id: 'settings', label: 'Settings', icon: Settings },
            ].map(tab => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                    activeTab === tab.id ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/30' : 'text-slate-400'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="p-6 md:p-8 max-w-7xl mx-auto w-full space-y-8">
            {/* ================= DASHBOARD TAB ================= */}
            {activeTab === 'dashboard' && (
              <>
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-2xl font-bold tracking-tight text-white">Command Dashboard</h2>
                    <p className="text-slate-400 text-sm">Real-time quantum telemetry and protocol orchestration overview.</p>
                  </div>
                  <div className="flex items-center space-x-3">
                    <button
                      onClick={() => addLog('quantum', 'System state re-indexed successfully.')}
                      className="flex items-center space-x-2 bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 px-3.5 py-2 rounded-xl text-xs font-mono transition cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Re-Index Cluster</span>
                    </button>
                  </div>
                </div>

                {/* Stats Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-cyan-500/5 rounded-full blur-2xl pointer-events-none" />
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono text-slate-400 uppercase tracking-wider">Total Protocols</span>
                      <div className="p-2 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                        <Layers className="w-4 h-4" />
                      </div>
                    </div>
                    <div className="mt-4 flex items-baseline space-x-2">
                      <span className="text-3xl font-black text-white font-mono">{stats.total}</span>
                      <span className="text-xs text-cyan-400 font-mono">+12% velocity</span>
                    </div>
                  </div>

                  <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-emerald-500/5 rounded-full blur-2xl pointer-events-none" />
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono text-slate-400 uppercase tracking-wider">Stabilized</span>
                      <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                    </div>
                    <div className="mt-4 flex items-baseline space-x-2">
                      <span className="text-3xl font-black text-white font-mono">{stats.stabilized}</span>
                      <span className="text-xs text-emerald-400 font-mono">Optimal</span>
                    </div>
                  </div>

                  <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-amber-500/5 rounded-full blur-2xl pointer-events-none" />
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono text-slate-400 uppercase tracking-wider">Synthesized</span>
                      <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
                        <Zap className="w-4 h-4" />
                      </div>
                    </div>
                    <div className="mt-4 flex items-baseline space-x-2">
                      <span className="text-3xl font-black text-white font-mono">{stats.synthesized}</span>
                      <span className="text-xs text-amber-400 font-mono">Active sync</span>
                    </div>
                  </div>

                  <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-purple-500/5 rounded-full blur-2xl pointer-events-none" />
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono text-slate-400 uppercase tracking-wider">Entangled / Init</span>
                      <div className="p-2 rounded-xl bg-purple-500/10 text-purple-400 border border-purple-500/20">
                        <Cpu className="w-4 h-4" />
                      </div>
                    </div>
                    <div className="mt-4 flex items-baseline space-x-2">
                      <span className="text-3xl font-black text-white font-mono">{stats.entangled + stats.initiated}</span>
                      <span className="text-xs text-purple-400 font-mono">Queued</span>
                    </div>
                  </div>
                </div>

                {/* Recent Activity & Quick Actions */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <div className="lg:col-span-2 bg-slate-900/40 border border-slate-800 rounded-2xl p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold text-lg text-white flex items-center space-x-2">
                        <Radio className="w-4 h-4 text-cyan-400" />
                        <span>Recent Neural Telemetry</span>
                      </h3>
                      <button
                        onClick={() => setActiveTab('stream')}
                        className="text-xs text-cyan-400 hover:underline font-mono"
                      >
                        View All Stream →
                      </button>
                    </div>

                    <div className="space-y-2.5">
                      {logs.slice(0, 5).map(log => (
                        <div key={log.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-950/60 border border-slate-800/60 text-xs font-mono">
                          <div className="flex items-center space-x-3">
                            <span className={`w-2 h-2 rounded-full ${
                              log.type === 'quantum' ? 'bg-cyan-400' :
                              log.type === 'success' ? 'bg-emerald-400' :
                              log.type === 'warn' ? 'bg-amber-400' : 'bg-slate-400'
                            }`} />
                            <span className="text-slate-300">{log.message}</span>
                          </div>
                          <span className="text-slate-500">{log.timestamp}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* System Load & Quick Control */}
                  <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-6 space-y-6">
                    <h3 className="font-bold text-lg text-white flex items-center space-x-2">
                      <Sliders className="w-4 h-4 text-indigo-400" />
                      <span>Cluster Status</span>
                    </h3>

                    <div className="space-y-4 text-xs font-mono">
                      <div>
                        <div className="flex justify-between mb-1">
                          <span className="text-slate-400">Node-Alpha (Resonance)</span>
                          <span className="text-emerald-400">98% Load</span>
                        </div>
                        <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden">
                          <div className="bg-emerald-500 h-full w-[98%]" />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between mb-1">
                          <span className="text-slate-400">Node-Omega (Entanglement)</span>
                          <span className="text-cyan-400">84% Load</span>
                        </div>
                        <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden">
                          <div className="bg-cyan-500 h-full w-[84%]" />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between mb-1">
                          <span className="text-slate-400">Node-Beta (Memory Purge)</span>
                          <span className="text-purple-400">62% Load</span>
                        </div>
                        <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden">
                          <div className="bg-purple-500 h-full w-[62%]" />
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-800">
                      <button
                        onClick={() => {
                          addLog('success', 'Full cluster diagnostic sweep completed with zero errors.');
                          alert('Cluster diagnostic sweep completed successfully!');
                        }}
                        className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 font-mono text-xs font-semibold transition border border-slate-700 cursor-pointer flex items-center justify-center space-x-2"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Run Cluster Diagnostic</span>
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* ================= PROTOCOL MATRIX TAB ================= */}
            {activeTab === 'matrix' && (
              <div className="space-y-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-2xl font-bold tracking-tight text-white">Protocol Matrix</h2>
                    <p className="text-slate-400 text-sm">Manage tasks across quantum transition states and nodes.</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Search protocols..."
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        className="bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-4 py-2 text-sm text-slate-200 focus:outline-none focus:border-cyan-500 font-mono w-60"
                      />
                    </div>

                    <select
                      value={filterPriority}
                      onChange={e => setFilterPriority(e.target.value)}
                      className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-sm text-slate-300 focus:outline-none focus:border-cyan-500 font-mono"
                    >
                      <option value="all">All Priorities</option>
                      <option value="low">Low Priority</option>
                      <option value="medium">Medium Priority</option>
                      <option value="high">High Priority</option>
                      <option value="critical">Critical</option>
                    </select>
                  </div>
                </div>

                {/* Kanban columns */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                  {(['initiated', 'entangled', 'synthesized', 'stabilized'] as const).map(status => {
                    const colTasks = filteredTasks.filter(t => t.status === status);
                    const statusTitles = {
                      initiated: { label: 'Initiated', color: 'border-slate-700 bg-slate-900/30', text: 'text-slate-400' },
                      entangled: { label: 'Entangled', color: 'border-purple-500/30 bg-purple-500/5', text: 'text-purple-400' },
                      synthesized: { label: 'Synthesized', color: 'border-amber-500/30 bg-amber-500/5', text: 'text-amber-400' },
                      stabilized: { label: 'Stabilized', color: 'border-emerald-500/30 bg-emerald-500/5', text: 'text-emerald-400' },
                    }[status];

                    return (
                      <div key={status} className={`border ${statusTitles.color} rounded-2xl p-4 flex flex-col min-h-[500px]`}>
                        <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-800">
                          <span className={`font-mono text-xs font-bold uppercase tracking-wider ${statusTitles.text}`}>
                            {statusTitles.label}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-slate-800 text-xs font-mono text-slate-300">
                            {colTasks.length}
                          </span>
                        </div>

                        <div className="space-y-3 flex-1">
                          {colTasks.map(task => (
                            <div
                              key={task.id}
                              className="bg-slate-900/80 border border-slate-800 hover:border-cyan-500/40 transition rounded-xl p-4 space-y-3 group shadow-md"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-mono text-xs text-cyan-400 font-semibold">{task.id}</span>
                                <span className={`text-[10px] px-2 py-0.5 rounded font-mono uppercase ${
                                  task.priority === 'critical' ? 'bg-red-500/20 text-red-400 border border-red-500/30' :
                                  task.priority === 'high' ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' :
                                  task.priority === 'medium' ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/30' :
                                  'bg-slate-800 text-slate-400'
                                }`}>
                                  {task.priority}
                                </span>
                              </div>

                              <div>
                                <h4 className="font-bold text-sm text-white group-hover:text-cyan-300 transition">{task.title}</h4>
                                <p className="text-xs text-slate-400 mt-1 line-clamp-2">{task.description}</p>
                              </div>

                              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 pt-2 border-t border-slate-800/80">
                                <span>{task.assignedNode}</span>
                                <span>Load: {task.quantumLoad}%</span>
                              </div>

                              {/* Action controls */}
                              <div className="flex items-center justify-between pt-1">
                                <select
                                  value={task.status}
                                  onChange={e => handleStatusChange(task.id, e.target.value as any)}
                                  className="bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-300 font-mono focus:outline-none focus:border-cyan-500"
                                >
                                  <option value="initiated">Init</option>
                                  <option value="entangled">Entangled</option>
                                  <option value="synthesized">Synthesized</option>
                                  <option value="stabilized">Stabilized</option>
                                </select>

                                <div className="flex items-center space-x-1">
                                  <button
                                    onClick={() => {
                                      setEditingTask(task);
                                      setFormTitle(task.title);
                                      setFormDesc(task.description);
                                      setFormPriority(task.priority);
                                      setFormNode(task.assignedNode);
                                      setFormLoad(task.quantumLoad);
                                      setIsTaskModalOpen(true);
                                    }}
                                    className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 transition cursor-pointer"
                                    title="Edit Protocol"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    onClick={() => handleDeleteTask(task.id)}
                                    className="p-1.5 rounded hover:bg-red-500/10 text-slate-400 hover:text-red-400 transition cursor-pointer"
                                    title="Purge Protocol"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                          {colTasks.length === 0 && (
                            <div className="h-32 flex items-center justify-center border border-dashed border-slate-800 rounded-xl text-slate-600 font-mono text-xs">
                              No protocols in {status}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ================= NEURAL STREAM TAB ================= */}
            {activeTab === 'stream' && (
              <div className="space-y-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-2xl font-bold tracking-tight text-white">Neural Stream & Telemetry</h2>
                    <p className="text-slate-400 text-sm">Live event logs and system diagnostic stream.</p>
                  </div>
                  <button
                    onClick={() => setLogs([])}
                    className="flex items-center space-x-2 bg-slate-900 hover:bg-red-500/10 text-slate-300 hover:text-red-400 border border-slate-800 px-3.5 py-2 rounded-xl text-xs font-mono transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Flush Stream Buffer</span>
                  </button>
                </div>

                <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-6 space-y-3 font-mono">
                  {logs.map(log => (
                    <div key={log.id} className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950 border border-slate-800/80 text-xs">
                      <div className="flex items-center space-x-3">
                        <span className={`w-2.5 h-2.5 rounded-full ${
                          log.type === 'quantum' ? 'bg-cyan-400 shadow-lg shadow-cyan-500/50' :
                          log.type === 'success' ? 'bg-emerald-400 shadow-lg shadow-emerald-500/50' :
                          log.type === 'warn' ? 'bg-amber-400 shadow-lg shadow-amber-500/50' : 'bg-slate-400'
                        }`} />
                        <span className="text-slate-200">{log.message}</span>
                      </div>
                      <div className="flex items-center space-x-3">
                        <span className="text-[10px] px-2 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800 uppercase">
                          {log.type}
                        </span>
                        <span className="text-slate-500">{log.timestamp}</span>
                      </div>
                    </div>
                  ))}
                  {logs.length === 0 && (
                    <div className="py-16 text-center text-slate-500">Stream buffer is empty.</div>
                  )}
                </div>
              </div>
            )}

            {/* ================= QUANTUM TERMINAL TAB ================= */}
            {activeTab === 'terminal' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-2xl font-bold tracking-tight text-white">Quantum Terminal</h2>
                  <p className="text-slate-400 text-sm">Direct command line interface to the PROTOQWNSR sub-kernel.</p>
                </div>

                <div className="bg-black border border-cyan-500/30 rounded-2xl p-6 font-mono text-xs shadow-2xl shadow-cyan-500/5 flex flex-col h-[500px]">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
                    <div className="flex items-center space-x-2">
                      <div className="w-3 h-3 rounded-full bg-red-500/80" />
                      <div className="w-3 h-3 rounded-full bg-amber-500/80" />
                      <div className="w-3 h-3 rounded-full bg-emerald-500/80" />
                      <span className="text-slate-500 ml-2">root@protoqwnsr-cluster:~</span>
                    </div>
                    <span className="text-cyan-400">SECURE SHELL</span>
                  </div>

                  <div className="flex-1 overflow-y-auto space-y-2 pr-2 text-slate-300">
                    {terminalHistory.map((line, idx) => (
                      <div key={idx} className={line.startsWith('>') ? 'text-cyan-300 font-semibold' : line.startsWith('===') ? 'text-indigo-400 font-bold' : ''}>
                        {line}
                      </div>
                    ))}
                  </div>

                  <form onSubmit={handleTerminalSubmit} className="mt-4 pt-3 border-t border-slate-800 flex items-center space-x-3">
                    <span className="text-cyan-400 font-bold">&gt;</span>
                    <input
                      type="text"
                      value={terminalInput}
                      onChange={e => setTerminalInput(e.target.value)}
                      placeholder="Type directive (e.g. help, status, sync)..."
                      className="flex-1 bg-transparent text-slate-100 focus:outline-none font-mono text-xs"
                      autoFocus
                    />
                    <button type="submit" className="px-3 py-1 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/30">
                      Execute
                    </button>
                  </form>
                </div>
              </div>
            )}

            {/* ================= METRICS & ANALYTICS TAB ================= */}
            {activeTab === 'analytics' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-2xl font-bold tracking-tight text-white">Metrics & Analytics</h2>
                  <p className="text-slate-400 text-sm">Deep inspection of quantum processing throughput and stability.</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-6 space-y-6">
                    <h3 className="font-bold text-base text-white flex items-center space-x-2">
                      <BarChart3 className="w-4 h-4 text-cyan-400" />
                      <span>Protocol State Distribution</span>
                    </h3>

                    <div className="space-y-4">
                      <div>
                        <div className="flex justify-between text-xs font-mono mb-1">
                          <span className="text-emerald-400">Stabilized ({stats.stabilized})</span>
                          <span className="text-slate-400">{Math.round((stats.stabilized / (stats.total || 1)) * 100)}%</span>
                        </div>
                        <div className="w-full bg-slate-800 h-3 rounded-full overflow-hidden">
                          <div className="bg-emerald-500 h-full transition-all duration-500" style={{ width: `${(stats.stabilized / (stats.total || 1)) * 100}%` }} />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs font-mono mb-1">
                          <span className="text-amber-400">Synthesized ({stats.synthesized})</span>
                          <span className="text-slate-400">{Math.round((stats.synthesized / (stats.total || 1)) * 100)}%</span>
                        </div>
                        <div className="w-full bg-slate-800 h-3 rounded-full overflow-hidden">
                          <div className="bg-amber-500 h-full transition-all duration-500" style={{ width: `${(stats.synthesized / (stats.total || 1)) * 100}%` }} />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs font-mono mb-1">
                          <span className="text-purple-400">Entangled ({stats.entangled})</span>
                          <span className="text-slate-400">{Math.round((stats.entangled / (stats.total || 1)) * 100)}%</span>
                        </div>
                        <div className="w-full bg-slate-800 h-3 rounded-full overflow-hidden">
                          <div className="bg-purple-500 h-full transition-all duration-500" style={{ width: `${(stats.entangled / (stats.total || 1)) * 100}%` }} />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs font-mono mb-1">
                          <span className="text-slate-400">Initiated ({stats.initiated})</span>
                          <span className="text-slate-400">{Math.round((stats.initiated / (stats.total || 1)) * 100)}%</span>
                        </div>
                        <div className="w-full bg-slate-800 h-3 rounded-full overflow-hidden">
                          <div className="bg-slate-500 h-full transition-all duration-500" style={{ width: `${(stats.initiated / (stats.total || 1)) * 100}%` }} />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-6 space-y-6">
                    <h3 className="font-bold text-base text-white flex items-center space-x-2">
                      <Cpu className="w-4 h-4 text-indigo-400" />
                      <span>Node Throughput Velocity</span>
                    </h3>

                    <div className="space-y-4 font-mono text-xs">
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800/80 flex items-center justify-between">
                        <div>
                          <div className="text-slate-300 font-bold">Node-Alpha Pipeline</div>
                          <div className="text-slate-500 text-[10px] mt-0.5">Resonance Sub-Grid</div>
                        </div>
                        <div className="text-right">
                          <span className="text-emerald-400 font-bold">14.2 GB/s</span>
                          <div className="text-[10px] text-slate-500">Latency: 0.4ms</div>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800/80 flex items-center justify-between">
                        <div>
                          <div className="text-slate-300 font-bold">Node-Omega Pipeline</div>
                          <div className="text-slate-500 text-[10px] mt-0.5">Entanglement Array</div>
                        </div>
                        <div className="text-right">
                          <span className="text-cyan-400 font-bold">18.6 GB/s</span>
                          <div className="text-[10px] text-slate-500">Latency: 0.2ms</div>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800/80 flex items-center justify-between">
                        <div>
                          <div className="text-slate-300 font-bold">Node-Beta Pipeline</div>
                          <div className="text-slate-500 text-[10px] mt-0.5">Memory Garbage Collector</div>
                        </div>
                        <div className="text-right">
                          <span className="text-purple-400 font-bold">8.4 GB/s</span>
                          <div className="text-[10px] text-slate-500">Latency: 1.1ms</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ================= SETTINGS TAB ================= */}
            {activeTab === 'settings' && (
              <div className="space-y-6 max-w-2xl">
                <div>
                  <h2 className="text-2xl font-bold tracking-tight text-white">Workspace Configuration</h2>
                  <p className="text-slate-400 text-sm">Manage persistent state, backup, and quantum parameters.</p>
                </div>

                <div className="bg-slate-900/40 border border-slate-800 rounded-2xl p-6 space-y-6">
                  <div className="space-y-4">
                    <h3 className="font-bold text-sm text-white uppercase tracking-wider font-mono text-cyan-400">Data Management</h3>
                    
                    <div className="flex items-center justify-between p-4 rounded-xl bg-slate-950 border border-slate-800">
                      <div>
                        <div className="font-medium text-sm text-white">Export Protocol Matrix</div>
                        <div className="text-xs text-slate-400">Download JSON backup of all tasks and telemetry.</div>
                      </div>
                      <button
                        onClick={() => {
                          const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(tasks, null, 2));
                          const dlAnchor = document.createElement('a');
                          dlAnchor.setAttribute("href", dataStr);
                          dlAnchor.setAttribute("download", `protoqwnsr_backup_${Date.now()}.json`);
                          document.body.appendChild(dlAnchor);
                          dlAnchor.click();
                          dlAnchor.remove();
                          addLog('success', 'Workspace state exported successfully.');
                        }}
                        className="flex items-center space-x-2 px-4 py-2 rounded-xl bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/30 transition text-xs font-mono cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export</span>
                      </button>
                    </div>

                    <div className="flex items-center justify-between p-4 rounded-xl bg-slate-950 border border-slate-800">
                      <div>
                        <div className="font-medium text-sm text-white">Purge Local Cache</div>
                        <div className="text-xs text-slate-400">Reset tasks to default state.</div>
                      </div>
                      <button
                        onClick={() => {
                          if (confirm('Are you sure you want to reset all protocols to default?')) {
                            localStorage.removeItem('protoqwnsr_tasks');
                            window.location.reload();
                          }
                        }}
                        className="flex items-center space-x-2 px-4 py-2 rounded-xl bg-red-500/20 text-red-300 border border-red-500/30 hover:bg-red-500/30 transition text-xs font-mono cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Reset Cache</span>
                      </button>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-800 space-y-4">
                    <h3 className="font-bold text-sm text-white uppercase tracking-wider font-mono text-indigo-400">Kernel Information</h3>
                    <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 font-mono text-xs space-y-2 text-slate-400">
                      <div>Application: <span className="text-slate-200">PROTOQWNSR (PROTO-Qwnsr3)</span></div>
                      <div>Sub-Kernel Version: <span className="text-slate-200">v3.4.2-release</span></div>
                      <div>Persistence: <span className="text-emerald-400">HTML5 LocalStorage</span></div>
                      <div>Environment: <span className="text-cyan-400">AI Studio Secure Runtime</span></div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Task Modal */}
      {isTaskModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="font-bold text-lg text-white">
                {editingTask ? `Edit Protocol: ${editingTask.id}` : 'Initiate New Protocol'}
              </h3>
              <button
                onClick={() => setIsTaskModalOpen(false)}
                className="text-slate-400 hover:text-white font-mono text-sm cursor-pointer"
              >
                [ESC]
              </button>
            </div>

            <form onSubmit={handleSaveTask} className="space-y-4">
              <div>
                <label className="block text-xs font-mono text-slate-400 uppercase mb-1">Protocol Title</label>
                <input
                  type="text"
                  required
                  value={formTitle}
                  onChange={e => setFormTitle(e.target.value)}
                  placeholder="e.g. Stabilize Sub-Space Grid"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-cyan-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-mono text-slate-400 uppercase mb-1">Directive Description</label>
                <textarea
                  rows={3}
                  value={formDesc}
                  onChange={e => setFormDesc(e.target.value)}
                  placeholder="Describe quantum operations and parameters..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-cyan-500 font-mono resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-mono text-slate-400 uppercase mb-1">Priority Level</label>
                  <select
                    value={formPriority}
                    onChange={e => setFormPriority(e.target.value as any)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-cyan-500 font-mono"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-mono text-slate-400 uppercase mb-1">Assigned Node</label>
                  <select
                    value={formNode}
                    onChange={e => setFormNode(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-cyan-500 font-mono"
                  >
                    <option value="Node-Alpha">Node-Alpha</option>
                    <option value="Node-Omega">Node-Omega</option>
                    <option value="Node-Beta">Node-Beta</option>
                    <option value="Node-Gamma">Node-Gamma</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs font-mono text-slate-400 uppercase mb-1">
                  <span>Quantum Load Index</span>
                  <span className="text-cyan-400">{formLoad}%</span>
                </div>
                <input
                  type="range"
                  min="1"
                  max="100"
                  value={formLoad}
                  onChange={e => setFormLoad(Number(e.target.value))}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-end space-x-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsTaskModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-mono transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-teal-500 hover:from-cyan-400 hover:to-teal-400 text-black font-bold text-xs font-mono transition shadow-lg shadow-cyan-500/20 cursor-pointer"
                >
                  {editingTask ? 'Update Protocol' : 'Initialize Protocol'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
