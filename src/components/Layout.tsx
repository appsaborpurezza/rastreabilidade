import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  ClipboardList,
  FlaskConical,
  Home,
  KeyRound,
  LogOut,
  Menu,
  PlusCircle,
  Printer,
  ScrollText,
  Search,
  Settings,
  Users,
  Wine,
  Wheat,
} from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { ROLE_LABEL } from '../lib/types';

const LOGO = `${import.meta.env.BASE_URL}logo.png`;

export function Layout({ children }: { children: ReactNode }) {
  const { profile, isAdmin, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);

  const items = [
    { to: '/', label: 'Início', icon: Home, end: true },
    { to: '/lotes', label: 'Lotes registrados', icon: ClipboardList, end: false },
    { to: '/rastreabilidade', label: 'Rastreabilidade', icon: Search, end: false },
    { to: '/aguardente', label: 'Aguardente', icon: Wine, end: false },
    { to: '/impressao-etiquetas', label: 'Impressão de etiquetas', icon: Printer, end: false },
    ...(isAdmin
      ? [
          { to: '/ingredientes', label: 'Ingredientes e embalagens', icon: Wheat, end: false },
          { to: '/receitas', label: 'Receitas', icon: FlaskConical, end: false },
          { to: '/usuarios', label: 'Usuários', icon: Users, end: false },
          { to: '/configuracoes', label: 'Configurações', icon: Settings, end: false },
        ]
      : []),
  ];

  return (
    <div className="shell">
      <aside className={`sidebar${open ? ' open' : ''}`} aria-label="Menu principal">
        <div className="brand">
          <img src={LOGO} alt="Sabor Purezza" />
          <div>
            <div className="brand-name">Sabor Purezza</div>
            <div className="brand-sub">Rastreabilidade</div>
          </div>
        </div>
        <nav className="nav">
          <NavLink to="/novo-lote" className="nav-new">
            <PlusCircle size={20} /> Novo lote
          </NavLink>
          {items.map((it) => (
            <NavLink key={it.to} to={it.to} end={it.end}>
              <it.icon size={20} /> {it.label}
            </NavLink>
          ))}
          <NavLink to="/minha-senha">
            <KeyRound size={20} /> Alterar senha
          </NavLink>
          <NavLink to="/manual">
            <ScrollText size={20} /> Manual do líder
          </NavLink>
        </nav>
        <div className="me">
          <div style={{ fontWeight: 650 }}>{profile?.full_name}</div>
          <div style={{ opacity: 0.8 }}>{profile ? ROLE_LABEL[profile.role] : ''}</div>
          <button type="button" className="btn" onClick={() => signOut()}>
            <LogOut size={18} /> Sair
          </button>
        </div>
      </aside>
      <div className={`backdrop${open ? ' open' : ''}`} onClick={() => setOpen(false)} />
      <div className="main">
        <header className="topbar">
          <button type="button" className="btn btn-icon" aria-label="Abrir menu" onClick={() => setOpen(true)}>
            <Menu size={24} />
          </button>
          <img src={LOGO} alt="" />
          <span className="title">Rastreabilidade</span>
          <NavLink to="/novo-lote" className="btn btn-new">
            <PlusCircle size={18} /> Novo lote
          </NavLink>
        </header>
        {children}
      </div>
    </div>
  );
}
