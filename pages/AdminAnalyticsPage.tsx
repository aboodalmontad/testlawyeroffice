import * as React from "react";
import { useData } from "../context/DataContext";
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { UserGroupIcon, ChartBarIcon, ClockIcon, ArrowPathIcon } from "../components/icons";
import { safe_revive_date, to_input_date_string } from "../utils/dateUtils";
import { get_service_supabase_client, get_supabase_client } from "../supabaseClient";

const StatCard: React.FC<{
  title: string;
  value: string | number;
  icon: React.ReactNode;
  color: string;
}> = ({ title, value, icon, color }) => (
  <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 flex items-center gap-6 transition-all hover:shadow-md hover:-translate-y-1">
    <div
      className={`w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 ${color}`}
    >
      {icon}
    </div>
    <div className="flex flex-col">
      <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-1">
        {title}
      </p>
      <p className="text-3xl font-black text-slate-900 tracking-tight">
        {value}
      </p>
    </div>
  </div>
);

const CustomTooltip = ({ active, payload, label, formatter }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="bg-slate-900 text-white p-4 shadow-2xl rounded-xl text-xs border border-slate-700 backdrop-blur-md bg-opacity-90">
        <p className="font-black mb-2 border-b border-slate-700 pb-2">
          {label}
        </p>
        {payload.map((pld: any, index: number) => (
          <div
            key={index}
            className="flex items-center justify-between gap-4 mt-1"
          >
            <span className="font-medium opacity-70">{pld.name}:</span>
            <span className="font-black" style={{ color: pld.color }}>
              {formatter ? formatter(pld.value) : pld.value}
            </span>
          </div>
        ))}
      </div>
    );
  }
  return null;
};

const AdminAnalyticsPage: React.FC = () => {
  const {
    unfiltered_data,
    is_data_loading: loading,
  } = useData();
  const [stats, setStats] = React.useState<any>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [isFetchingLive, setIsFetchingLive] = React.useState<boolean>(false);
  const [lastRefreshedAt, setLastRefreshedAt] = React.useState<Date>(new Date());

  const fetchLiveAnalytics = React.useCallback(async () => {
    setIsFetchingLive(true);
    setError(null);

    try {
      const supabase = get_service_supabase_client() || get_supabase_client();
      if (!supabase) {
        throw new Error("تعذر الاتصال بقاعدة البيانات السحابية.");
      }

      const today = new Date();
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(today.getDate() - 30);

      // Fetch live counts and distributions from Supabase
      const [
        { count: totalClientsCount },
        { data: allCasesData },
        { count: totalSessionsCount },
        { count: totalDocsCount },
        { data: allProfilesData },
        { data: allTasksData },
      ] = await Promise.all([
        supabase.from("clients").select("*", { count: "exact", head: true }),
        supabase.from("cases").select("id, status, user_id"),
        supabase.from("sessions").select("*", { count: "exact", head: true }),
        supabase.from("case_documents").select("*", { count: "exact", head: true }),
        supabase.from("profiles").select("id, full_name, created_at, is_approved, subscription_end_date"),
        supabase.from("admin_tasks").select("id, user_id, completed"),
      ]);

      const profiles = allProfilesData || [];
      const cases = allCasesData || [];
      const tasks = allTasksData || [];

      const activeSubscriptions = profiles.filter(
        (p: any) =>
          p.subscription_end_date &&
          safe_revive_date(p.subscription_end_date) >= today,
      ).length;
      const pendingApprovals = profiles.filter((p: any) => !p.is_approved).length;

      const caseStatusCounts = cases.reduce(
        (acc: Record<string, number>, c: any) => {
          acc[c.status] = (acc[c.status] || 0) + 1;
          return acc;
        },
        {} as Record<string, number>,
      );

      const caseStatusData = [
        { name: "نشطة", value: caseStatusCounts.active || 0 },
        { name: "مغلقة", value: caseStatusCounts.closed || 0 },
        { name: "معلقة", value: caseStatusCounts.on_hold || 0 },
      ].filter((d) => d.value > 0);

      const userSignups = profiles
        .filter(
          (p: any) =>
            p.created_at && safe_revive_date(p.created_at) >= thirtyDaysAgo,
        )
        .reduce(
          (acc: Record<string, number>, p: any) => {
            const dateStr = to_input_date_string(
              safe_revive_date(p.created_at!),
            );
            acc[dateStr] = (acc[dateStr] || 0) + 1;
            return acc;
          },
          {} as Record<string, number>,
        );

      const userSignupsData = Object.entries(userSignups)
        .map(([date, count]) => ({ date, "مستخدمين جدد": count }))
        .sort(
          (a, b) =>
            safe_revive_date(a.date).getTime() -
            safe_revive_date(b.date).getTime(),
        );

      // Count entries per user
      const casesByUser: Record<string, number> = {};
      cases.forEach((c: any) => {
        if (c.user_id) casesByUser[c.user_id] = (casesByUser[c.user_id] || 0) + 1;
      });

      const tasksByUser: Record<string, number> = {};
      tasks.forEach((t: any) => {
        if (t.user_id) tasksByUser[t.user_id] = (tasksByUser[t.user_id] || 0) + 1;
      });

      const activityByUser = profiles
        .map((p: any) => {
          const caseCount = casesByUser[p.id] || 0;
          const taskCount = tasksByUser[p.id] || 0;
          return {
            id: p.id,
            name: p.full_name,
            "عدد الإدخالات": caseCount + taskCount,
          };
        })
        .sort((a: any, b: any) => b["عدد الإدخالات"] - a["عدد الإدخالات"])
        .slice(0, 10);

      setStats({
        totalUsers: profiles.length,
        activeSubscriptions,
        pendingApprovals,
        caseStatusData,
        userSignupsData,
        activityByUser,
        totalClients: totalClientsCount ?? 0,
        activeCases: caseStatusCounts.active || 0,
        totalSessions: totalSessionsCount ?? 0,
        totalDocuments: totalDocsCount ?? 0,
        isLive: true,
      });
      setLastRefreshedAt(new Date());
    } catch (err: any) {
      console.warn("Live analytics fetch failed, falling back to local:", err);
      // Fallback to local unfiltered_data
      const {
        profiles = [],
        clients = [],
        admin_tasks = [],
        documents = [],
      } = unfiltered_data || {};

      const today = new Date();
      const activeSubscriptions = profiles.filter(
        (p: any) =>
          p.subscription_end_date &&
          safe_revive_date(p.subscription_end_date) >= today,
      ).length;
      const pendingApprovals = profiles.filter((p: any) => !p.is_approved).length;

      const allCases = clients.flatMap((c: any) => c.cases || []);
      const caseStatusCounts = allCases.reduce(
        (acc: Record<string, number>, c: any) => {
          acc[c.status] = (acc[c.status] || 0) + 1;
          return acc;
        },
        {} as Record<string, number>,
      );

      const caseStatusData = [
        { name: "نشطة", value: caseStatusCounts.active || 0 },
        { name: "مغلقة", value: caseStatusCounts.closed || 0 },
        { name: "معلقة", value: caseStatusCounts.on_hold || 0 },
      ].filter((d) => d.value > 0);

      const totalSessions = clients.flatMap((c: any) =>
        (c.cases || []).flatMap((cs: any) =>
          (cs.stages || []).flatMap((st: any) => st.sessions || []),
        ),
      ).length;

      setStats({
        totalUsers: profiles.length,
        activeSubscriptions,
        pendingApprovals,
        caseStatusData,
        userSignupsData: [],
        activityByUser: [],
        totalClients: clients.length,
        activeCases: allCases.filter((c: any) => c.status === "active").length,
        totalSessions,
        totalDocuments: documents.length,
        isLive: false,
      });
    } finally {
      setIsFetchingLive(false);
    }
  }, [unfiltered_data]);

  React.useEffect(() => {
    fetchLiveAnalytics();
  }, [fetchLiveAnalytics]);
  if (!stats)
    return (
      <div className="text-center p-8">
        لا توجد بيانات كافية لعرض التحليلات.
      </div>
    );

  const PIE_COLORS = ["#3B82F6", "#10B981", "#F59E0B"];

  return (
    <div className="space-y-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">
            التحليلات والإحصائيات
          </h1>
          <p className="text-slate-500 mt-1">
            نظرة شاملة على أداء النظام ونمو المستخدمين.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => fetchLiveAnalytics()}
            disabled={isFetchingLive}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-sm ${
              isFetchingLive
                ? "bg-slate-100 text-slate-400 cursor-wait"
                : stats.isLive
                  ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"
                  : "bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200"
            }`}
            title="جلب وتحديث التحليلات الحالية مباشرة من السحابة"
          >
            <ArrowPathIcon
              className={`w-4 h-4 ${isFetchingLive ? "animate-spin" : ""}`}
            />
            <span>
              {isFetchingLive
                ? "جاري التحديث..."
                : stats.isLive
                  ? "بيانات حية من السحابة"
                  : "تحديث من السحابة"}
            </span>
          </button>
          <div className="px-4 py-2 bg-slate-100 text-slate-600 rounded-xl border border-slate-200 font-bold text-xs">
            توقيت التحديث: {lastRefreshedAt.toLocaleTimeString("ar-EG")}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <StatCard
          title="إجمالي المستخدمين"
          value={stats.totalUsers}
          icon={<UserGroupIcon className="w-7 h-7" />}
          color="bg-blue-100 text-blue-600"
        />
        <StatCard
          title="الاشتراكات النشطة"
          value={stats.activeSubscriptions}
          icon={<ChartBarIcon className="w-7 h-7" />}
          color="bg-green-100 text-green-600"
        />
        <StatCard
          title="الطلبات المعلقة"
          value={stats.pendingApprovals}
          icon={<ClockIcon className="w-7 h-7" />}
          color="bg-amber-100 text-amber-600"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-[10px] font-bold text-slate-400 uppercase mb-1">
            إجمالي الموكلين
          </p>
          <p className="text-2xl font-black text-slate-900">
            {stats.totalClients}
          </p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-[10px] font-bold text-slate-400 uppercase mb-1">
            القضايا النشطة
          </p>
          <p className="text-2xl font-black text-blue-600">
            {stats.activeCases}
          </p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-[10px] font-bold text-slate-400 uppercase mb-1">
            الجلسات المسجلة
          </p>
          <p className="text-2xl font-black text-green-600">
            {stats.totalSessions}
          </p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-[10px] font-bold text-slate-400 uppercase mb-1">
            الوثائق المرفوعة
          </p>
          <p className="text-2xl font-black text-purple-600">
            {stats.totalDocuments}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="bg-white p-8 rounded-2xl shadow-sm border border-slate-200">
          <h3 className="font-black mb-8 text-slate-800 flex items-center gap-2">
            <div className="w-2 h-6 bg-blue-600 rounded-full"></div>
            نمو المستخدمين (آخر 30 يوم)
          </h3>
          <ResponsiveContainer width="100%" height={350}>
            <LineChart
              data={stats.userSignupsData}
              margin={{ top: 5, right: 20, left: -10, bottom: 5 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="#f1f5f9"
              />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 10, fontWeight: 700, fill: "#94a3b8" }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 10, fontWeight: 700, fill: "#94a3b8" }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<CustomTooltip />} />
              <Legend
                verticalAlign="top"
                align="right"
                iconType="circle"
                wrapperStyle={{
                  paddingBottom: "20px",
                  fontSize: "12px",
                  fontWeight: 700,
                }}
              />
              <Line
                type="monotone"
                dataKey="مستخدمين جدد"
                stroke="#3B82F6"
                strokeWidth={4}
                dot={{ r: 6, fill: "#3B82F6", strokeWidth: 2, stroke: "#fff" }}
                activeDot={{ r: 8, strokeWidth: 0 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="bg-white p-8 rounded-2xl shadow-sm border border-slate-200">
          <h3 className="font-black mb-8 text-slate-800 flex items-center gap-2">
            <div className="w-2 h-6 bg-green-500 rounded-full"></div>
            توزيع حالات القضايا
          </h3>
          <ResponsiveContainer width="100%" height={350}>
            <PieChart>
              <Pie
                data={stats.caseStatusData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={80}
                outerRadius={120}
                paddingAngle={5}
                stroke="none"
              >
                {stats.caseStatusData.map((_entry: any, index: number) => (
                  <Cell
                    key={`cell-${index}`}
                    fill={PIE_COLORS[index % PIE_COLORS.length]}
                  />
                ))}
              </Pie>
              <Tooltip content={<CustomTooltip />} />
              <Legend
                verticalAlign="bottom"
                align="center"
                iconType="circle"
                wrapperStyle={{
                  paddingTop: "20px",
                  fontSize: "12px",
                  fontWeight: 700,
                }}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="bg-white p-8 rounded-2xl shadow-sm border border-slate-200">
        <h3 className="font-black mb-8 text-slate-800 flex items-center gap-2">
          <div className="w-2 h-6 bg-purple-600 rounded-full"></div>
          أكثر المستخدمين نشاطاً (حسب عدد الإدخالات)
        </h3>
        <ResponsiveContainer width="100%" height={450}>
          <BarChart
            data={stats.activityByUser}
            layout="vertical"
            margin={{ top: 5, right: 30, left: 80, bottom: 5 }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              horizontal={false}
              stroke="#f1f5f9"
            />
            <XAxis type="number" hide />
            <YAxis
              dataKey="name"
              type="category"
              width={100}
              tick={{ fontSize: 11, fontWeight: 700, fill: "#64748b" }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip content={<CustomTooltip />} />
            <Bar
              dataKey="عدد الإدخالات"
              fill="#6366f1"
              radius={[0, 10, 10, 0]}
              barSize={24}
            />
          </BarChart>
        </ResponsiveContainer>

        <div className="mt-10 overflow-x-auto">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-6 py-4 font-bold text-slate-700">المستخدم</th>
                <th className="px-6 py-4 font-bold text-slate-700">
                  إجمالي الإدخالات
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stats.activityByUser.map((user: any) => (
                <tr
                  key={user.id}
                  className="hover:bg-slate-50 transition-colors"
                >
                  <td className="px-6 py-4 font-bold text-slate-900">
                    {user.name}
                  </td>
                  <td className="px-6 py-4 text-slate-600">
                    {user["عدد الإدخالات"]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default AdminAnalyticsPage;
