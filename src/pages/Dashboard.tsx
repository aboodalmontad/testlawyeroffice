import * as React from 'react';
import { useState, useEffect, useRef } from 'react';
import type { Session as AuthSession, User } from '@supabase/supabase-js';
import { useNavigate } from 'react-router-dom';

import ClientsPage from './ClientsPage';
import HomePage from './HomePage';
import AccountingPage from './AccountingPage';
import SettingsPage from './SettingsPage';
import AdminDashboard from './AdminDashboard';
import PendingApprovalPage from './PendingApprovalPage';
import SubscriptionExpiredPage from './SubscriptionExpiredPage';

import ConfigurationModal from '../../components/ConfigurationModal';
import { useSupabaseData, SyncStatus } from '../../hooks/useSupabaseData';
import { UserIcon, CalculatorIcon, Cog6ToothIcon, PowerIcon, CalendarDaysIcon, ClipboardDocumentCheckIcon, ExclamationTriangleIcon, ArrowPathIcon, PrintIcon } from '../../components/icons';
import ContextMenu from '../../components/ContextMenu';
import AdminTaskModal from '../../components/AdminTaskModal';
import { get_supabase_client } from '../../src/supabaseClient';
import { DataProvider } from '../../context/DataContext';
import { safe_revive_date } from '../../utils/dateUtils';
import { printElement } from '../../utils/printUtils';
import SyncStatusIndicator from '../../components/SyncStatusIndicator';
import NotificationCenter from '../../components/RealtimeNotifier';

type Page = 'home' | 'admin-tasks' | 'clients' | 'accounting' | 'settings';

interface NavbarProps {
    currentPage: Page;
    onNavigate: (page: Page) => void;
    onLogout: () => void;
    sync_status: SyncStatus;
    last_sync_error: string | null;
    is_dirty: boolean;
    is_online: boolean;
    on_manual_sync: () => void;
    userName: string;
    is_auto_sync_enabled: boolean;
    permissions: any;
    sync_log?: any[];
    on_clear_log?: () => void;
}

const Navbar: React.FC<NavbarProps> = ({ currentPage, onNavigate, onLogout, sync_status, last_sync_error, is_dirty, is_online, on_manual_sync, userName, is_auto_sync_enabled, permissions, sync_log, on_clear_log }) => {
    const navItems = [
        { id: 'home', label: 'المفكرة', icon: CalendarDaysIcon, visible: permissions.can_view_agenda }, 
        { id: 'admin-tasks', label: 'المهام', icon: ClipboardDocumentCheckIcon, visible: permissions.can_view_admin_tasks },
        { id: 'clients', label: 'الموكلين', icon: UserIcon, visible: permissions.can_view_clients },
        { id: 'accounting', label: 'المحاسبة', icon: CalculatorIcon, visible: permissions.can_view_finance },
    ].filter(i => i.visible);

    return (
        <header className="bg-white shadow-md p-2 sm:p-4 flex justify-between items-center no-print sticky top-0 z-30">
            <div className="flex items-center gap-4">
                <h1 className="text-lg font-bold text-gray-800 hidden sm:block">مكتب المحامي</h1>
                <div className="flex items-center gap-2 px-3 py-1 bg-blue-50 rounded-full border border-blue-100">
                    <UserIcon className="w-4 h-4 text-blue-600" />
                    <span className="text-xs font-bold text-blue-800 truncate max-w-[120px]">{userName}</span>
                </div>
                 <div className="hidden md:flex items-center gap-1">
                    {navItems.map(item => (
                        <button key={item.id} onClick={() => onNavigate(item.id as Page)} className={`px-3 py-2 rounded-md text-sm font-medium transition-colors ${currentPage === item.id ? 'bg-blue-100 text-blue-700' : 'text-gray-600 hover:bg-gray-100'}`}>
                            {item.label}
                        </button>
                    ))}
                </div>
            </div>
            <div className="flex items-center gap-2">
                <button onClick={() => {
                    const agendaElement = document.getElementById('print-section');
                    if (agendaElement) {
                        printElement(agendaElement);
                    } else {
                        window.print();
                    }
                }} className="p-2 rounded-full text-gray-500 hover:bg-gray-100" title="طباعة">
                    <PrintIcon className="w-5 h-5" />
                </button>
                <SyncStatusIndicator 
                    status={sync_status} 
                    last_error={last_sync_error} 
                    is_dirty={is_dirty} 
                    is_online={is_online} 
                    on_manual_sync={on_manual_sync} 
                    is_auto_sync_enabled={is_auto_sync_enabled} 
                    sync_log={sync_log}
                    on_clear_log={on_clear_log}
                />
                <button onClick={() => onNavigate('settings')} className="p-2 rounded-full text-gray-500 hover:bg-gray-100"><Cog6ToothIcon className="w-5 h-5" /></button>
                <button onClick={onLogout} className="p-2 text-red-500 hover:bg-red-50 rounded-full"><PowerIcon className="w-5 h-5" /></button>
            </div>
        </header>
    );
};

interface BottomNavProps {
    currentPage: Page;
    onNavigate: (page: Page) => void;
    permissions: any;
}

const BottomNav: React.FC<BottomNavProps> = ({ currentPage, onNavigate, permissions }) => {
    const navItems = [
        { id: 'home', label: 'المفكرة', icon: CalendarDaysIcon, visible: permissions.can_view_agenda }, 
        { id: 'admin-tasks', label: 'المهام', icon: ClipboardDocumentCheckIcon, visible: permissions.can_view_admin_tasks },
        { id: 'clients', label: 'الموكلين', icon: UserIcon, visible: permissions.can_view_clients },
        { id: 'accounting', label: 'المحاسبة', icon: CalculatorIcon, visible: permissions.can_view_finance },
    ].filter(i => i.visible);

    if (navItems.length === 0) return null;

    return (
        <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 flex justify-around items-center z-40 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)] no-print">
            {navItems.map(item => {
                const Icon = item.icon;
                const isActive = currentPage === item.id;
                return (
                    <button
                        key={item.id}
                        onClick={() => onNavigate(item.id as Page)}
                        className={`flex flex-col items-center justify-center w-full py-2 space-y-1 transition-colors ${isActive ? 'text-blue-600' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'}`}
                    >
                        <Icon className={`w-6 h-6 ${isActive ? 'text-blue-600' : 'text-gray-500'}`} />
                        <span className="text-[10px] font-medium">{item.label}</span>
                    </button>
                );
            })}
        </nav>
    );
};

const OfflineBanner: React.FC<{ isOnline: boolean; syncStatus: SyncStatus; onSync: () => void }> = ({ isOnline, syncStatus }) => {
    const [showBackOnline, setShowBackOnline] = useState(false);
    const prevOnline = useRef(isOnline);

    useEffect(() => {
        if (isOnline && !prevOnline.current) {
            setShowBackOnline(true);
            const timer = setTimeout(() => setShowBackOnline(false), 5000);
            return () => clearTimeout(timer);
        }
        prevOnline.current = isOnline;
    }, [isOnline]);

    if (!isOnline) {
        return (
            <div className="bg-amber-600 text-white text-center py-1.5 px-4 text-xs font-bold no-print shadow-inner flex items-center justify-center gap-2">
                <ExclamationTriangleIcon className="w-4 h-4" />
                <span>أنت تعمل الآن في وضع عدم الاتصال. التغييرات محفوظة محلياً.</span>
            </div>
        );
    }

    if (showBackOnline) {
        return (
            <div className="bg-green-600 text-white text-center py-1.5 px-4 text-xs font-bold no-print shadow-inner flex items-center justify-center gap-2">
                <ArrowPathIcon className={`w-4 h-4 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                <span>تم استعادة الاتصال. جاري مزامنة بياناتك مع السحابة...</span>
            </div>
        );
    }

    return null;
};

export default function Dashboard() {
    const [session, setSession] = useState<AuthSession | null>(null);
    const [isAuthLoading, setIsAuthLoading] = useState(true);
    const [showConfigModal, setShowConfigModal] = useState(false);
    const [currentPage, setCurrentPage] = useState<Page>('home');
    const [isAdminTaskModalOpen, setIsAdminTaskModalOpen] = useState(false);
    const [adminTaskInitialData, setAdminTaskInitialData] = useState<any>(undefined);
    const [contextMenu, setContextMenu] = useState<any>({ isOpen: false, position: { x: 0, y: 0 }, menuItems: [] });
    const [selectedDate, setSelectedDate] = useState(new Date());
    const navigate = useNavigate();
    
    const supabase = get_supabase_client();
    const data = useSupabaseData(session?.user ?? null, isAuthLoading);
    const { sync_log: syncLog, clear_sync_log: clearSyncLog } = data;
    const isOnline = data.is_online;

    const [isCreatingProfile, setIsCreatingProfile] = useState(false);

    const createMissingProfile = async () => {
        if (!session?.user || !supabase) return;
        setIsCreatingProfile(true);
        try {
            const { user } = session;
            console.log("Attempting to create missing profile for:", user.id);
            
            const newProfile = {
                id: user.id,
                full_name: user.user_metadata?.full_name || "مستخدم جديد",
                mobile_number: user.user_metadata?.mobile_number || "",
                role: (user.email === 'nahwiabdo@gmail.com' || user.email === 'avocat.nahwi@gmail.com') ? 'admin' : 'user',
                is_approved: true,
                is_active: true,
                mobile_verified: true,
                subscription_start_date: new Date().toISOString(),
                subscription_end_date: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
            };
            
            const { error } = await supabase.from('profiles').upsert([newProfile]);
            if (error) throw error;
            
            console.log("Profile created successfully");
            await data.fetch_and_refresh();
        } catch (err: any) {
            console.error("Failed to create profile:", err);
        } finally {
            setIsCreatingProfile(false);
        }
    };

    useEffect(() => {
        const checkSession = async () => {
            if (!supabase) { setIsAuthLoading(false); return; }
            const { data: { session: currentSession } } = await supabase.auth.getSession();
            setSession(currentSession);
            setIsAuthLoading(false);
        };
        checkSession();

        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, newSession) => {
            setSession(newSession);
            setIsAuthLoading(false);
        });
        return () => subscription.unsubscribe();
    }, [supabase]);

    const profile = session ? data.profiles.find(p => p.id === session.user.id) : null;
    
    useEffect(() => {
        if (session && profile && (session.user.email === 'nahwiabdo@gmail.com' || session.user.email === 'avocat.nahwi@gmail.com')) {
            if (profile.role !== 'admin') {
                const updateAdminRole = async () => {
                    try {
                        const { error } = await supabase!.from('profiles').update({ role: 'admin' }).eq('id', session.user.id);
                        if (!error) {
                            data.fetch_and_refresh();
                        }
                    } catch (err) {
                        console.error("Critical error updating admin role:", err);
                    }
                };
                updateAdminRole();
            }
        }
    }, [session, profile, supabase, data]);

    const userName = profile?.full_name || session?.user.user_metadata?.full_name || "مستخدم";

    const handleLogout = async () => {
        if (supabase) await supabase.auth.signOut();
        navigate('/login');
    };

    if (isAuthLoading) return <div className="fixed inset-0 bg-white flex items-center justify-center"><ArrowPathIcon className="w-10 h-10 animate-spin text-blue-600"/></div>;
    if (showConfigModal) return <ConfigurationModal onRetry={() => { setShowConfigModal(false); data.manual_sync(); }} />;
    if (data.sync_status === 'unconfigured' || data.sync_status === 'uninitialized') return <ConfigurationModal onRetry={data.manual_sync} />;
    
    if (!session) {
        navigate('/login');
        return null;
    }

    if ((data.is_data_loading || data.sync_status === 'syncing' || data.sync_status === 'loading' || isCreatingProfile) && !profile) {
        return <div className="fixed inset-0 bg-white flex flex-col items-center justify-center"><ArrowPathIcon className="w-10 h-10 animate-spin text-blue-600 mb-4"/><p className="text-gray-600">جاري إعداد حسابك...</p></div>;
    }

    if (!profile && !data.is_data_loading && data.sync_status !== 'syncing' && data.sync_status !== 'loading' && isOnline) {
        return (
            <div className="flex flex-col items-center justify-center min-h-screen bg-gray-50 text-center p-6" dir="rtl">
                <ExclamationTriangleIcon className="w-16 h-16 text-amber-500 mb-4"/>
                <h2 className="text-xl font-bold">لم يتم العثور على ملفك الشخصي</h2>
                <p className="text-gray-600 mt-2">يبدو أن حسابك مسجل في النظام ولكن لم نتمكن من العثور على بيانات ملفك الشخصي في قاعدة البيانات.</p>
                <div className="mt-6 flex flex-col gap-2 w-full max-w-md">
                    <button onClick={createMissingProfile} disabled={isCreatingProfile} className="px-6 py-2 bg-green-600 text-white rounded-lg disabled:opacity-50">
                        {isCreatingProfile ? 'جاري الإنشاء...' : 'إنشاء ملف شخصي جديد'}
                    </button>
                    <button onClick={handleLogout} className="px-6 py-2 text-red-600 hover:bg-red-50 rounded-lg">تسجيل الخروج</button>
                </div>
            </div>
        );
    }

    if (profile && profile.role === 'admin') {
        return (
            <DataProvider value={data}>
                <div className="flex flex-col h-screen bg-gray-50">
                    <OfflineBanner isOnline={isOnline} syncStatus={data.sync_status} onSync={data.manual_sync} />
                    <AdminDashboard 
                        on_logout={handleLogout} 
                        on_open_config={() => setShowConfigModal(true)} 
                        sync_log={syncLog}
                        on_clear_log={clearSyncLog}
                    />
                    <NotificationCenter appointmentAlerts={data.triggered_alerts} realtimeAlerts={data.realtime_alerts} userApprovalAlerts={data.user_approval_alerts} dismissAppointmentAlert={data.dismiss_alert} dismissRealtimeAlert={data.dismiss_realtime_alert} dismissUserApprovalAlert={data.dismiss_user_approval_alert} />
                </div>
            </DataProvider>
        );
    }

    if (profile && (!profile.is_approved || !profile.is_active) && profile.role !== 'admin') return <PendingApprovalPage onLogout={handleLogout} />;
    if (profile && profile.subscription_end_date && safe_revive_date(profile.subscription_end_date) < new Date()) return <SubscriptionExpiredPage onLogout={handleLogout} />;

    return (
        <DataProvider value={data}>
            <div className="flex flex-col h-screen print:h-auto bg-gray-50 print:bg-white" dir="rtl">
                <OfflineBanner isOnline={isOnline} syncStatus={data.sync_status} onSync={data.manual_sync} />
                <Navbar 
                    currentPage={currentPage} 
                    onNavigate={setCurrentPage} 
                    onLogout={handleLogout} 
                    sync_status={data.sync_status} 
                    last_sync_error={data.last_sync_error} 
                    is_dirty={data.is_dirty} 
                    is_online={isOnline} 
                    on_manual_sync={data.manual_sync} 
                    userName={userName} 
                    is_auto_sync_enabled={true} 
                    permissions={data.permissions} 
                    sync_log={syncLog}
                    on_clear_log={clearSyncLog}
                />
                <main className="flex-grow p-4 overflow-y-auto print:overflow-visible print:p-0 pb-24 md:pb-4 print:pb-0">
                    {data.is_data_loading && <div className="p-4 text-center text-gray-500 flex items-center justify-center gap-2"><ArrowPathIcon className="w-4 h-4 animate-spin"/> جاري جلب آخر التحديثات...</div>}
                    {currentPage === 'home' && <HomePage on_open_admin_task_modal={(initialData) => { setAdminTaskInitialData(initialData); setIsAdminTaskModalOpen(true); }} show_context_menu={(e, m) => setContextMenu({isOpen: true, position: {x: e.clientX, y: e.clientY}, menuItems: m})} main_view="agenda" selected_date={selectedDate} set_selected_date={setSelectedDate} />}
                    {currentPage === 'clients' && <ClientsPage on_open_admin_task_modal={(initialData) => { setAdminTaskInitialData(initialData); setIsAdminTaskModalOpen(true); }} show_context_menu={(e, m) => setContextMenu({isOpen: true, position: {x: e.clientX, y: e.clientY}, menuItems: m})} on_create_invoice={()=>{}} />}
                    {currentPage === 'accounting' && <AccountingPage clear_initial_invoice_data={()=>{}} />}
                    {currentPage === 'settings' && <SettingsPage />}
                    {currentPage === 'admin-tasks' && <HomePage on_open_admin_task_modal={(initialData) => { setAdminTaskInitialData(initialData); setIsAdminTaskModalOpen(true); }} show_context_menu={(e, m) => setContextMenu({isOpen: true, position: {x: e.clientX, y: e.clientY}, menuItems: m})} main_view="admin_tasks" selected_date={selectedDate} set_selected_date={setSelectedDate} />}
                </main>
                <AdminTaskModal 
                    isOpen={isAdminTaskModalOpen} 
                    onClose={() => setIsAdminTaskModalOpen(false)} 
                    initialData={adminTaskInitialData}
                    onSubmit={(taskData) => {
                        if (taskData.id) {
                            data.set_admin_tasks((prev: any[]) => prev.map(t => t.id === taskData.id ? { ...t, ...taskData, user_id: data.effective_user_id, updated_at: new Date().toISOString() } : t));
                        } else {
                            data.set_admin_tasks((prev: any[]) => [...prev, { ...taskData, id: `task-${Date.now()}`, completed: false, user_id: data.effective_user_id, updated_at: new Date().toISOString() }]);
                        }
                        setIsAdminTaskModalOpen(false);
                    }} 
                    assistants={data.assistants} 
                />
                <ContextMenu isOpen={contextMenu.isOpen} position={contextMenu.position} menuItems={contextMenu.menuItems} onClose={() => setContextMenu({...contextMenu, isOpen: false})} />
                <NotificationCenter appointmentAlerts={data.triggered_alerts} realtimeAlerts={data.realtime_alerts} userApprovalAlerts={data.user_approval_alerts} dismissAppointmentAlert={data.dismiss_alert} dismissRealtimeAlert={data.dismiss_realtime_alert} dismissUserApprovalAlert={data.dismiss_user_approval_alert} />
                <BottomNav currentPage={currentPage} onNavigate={setCurrentPage} permissions={data.permissions} />
            </div>
        </DataProvider>
    );
}
