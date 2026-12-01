import React, { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';

export const AppLayout: React.FC = () => {
  const [collapsed, setCollapsed] = useState(false);
  // Celular: o menu lateral fica escondido e abre como gaveta pelo botão do cabeçalho
  const [mobileOpen, setMobileOpen] = useState(false);
  // Dentro de um projeto (planilha e Gantt) o conteúdo usa a largura toda da tela
  const { pathname } = useLocation();
  const wide = /^\/projetos\/[^/]+/.test(pathname);

  return (
    <div className="min-h-screen bg-slate-50 flex">
      <Sidebar
        collapsed={collapsed}
        onToggle={() => setCollapsed(!collapsed)}
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
      />
      <div
        className={`flex-1 min-w-0 flex flex-col min-h-screen transition-all duration-300 ${
          collapsed ? 'md:ml-20' : 'md:ml-64'
        }`}
      >
        <Header onMenu={() => setMobileOpen(true)} />
        <main className={`flex-1 w-full mx-auto ${wide ? 'p-3 sm:p-4 md:px-8 md:py-6' : 'p-3 sm:p-4 md:p-6 max-w-7xl'}`}>
          <Outlet />
        </main>
      </div>
    </div>
  );
};
