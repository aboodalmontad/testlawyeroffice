import * as React from 'react';
import { PowerIcon, CheckCircleIcon } from '../components/icons';
import { get_supabase_client } from '../supabaseClient';
import { useData } from '../context/DataContext';

interface VerificationPageProps {
    onLogout: () => void;
}

const VerificationPage: React.FC<VerificationPageProps> = ({ onLogout }) => {
    const [code, setCode] = React.useState('');
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [success, setSuccess] = React.useState(false);
    const { manual_sync } = useData();
    const supabase = get_supabase_client();

    const handleVerify = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError(null);

        if (!supabase) {
            setError("يرجى الاتصال بالإنترنت لإتمام توثيق رقم الهاتف.");
            setLoading(false);
            return;
        }

        const cleanCode = code.replace(/\D/g, '').slice(0, 6);

        try {
            const { data: secureRes, error: secureErr } = await supabase.rpc('verify_mobile_otp_secure', {
                p_code: cleanCode
            });

            if (!secureErr && secureRes?.success) {
                setSuccess(true);
                await manual_sync({ force: true });
                setTimeout(() => window.location.reload(), 1200);
                return;
            }

            if (secureErr && !/does not exist|could not find/i.test(String(secureErr.message || ''))) {
                throw secureErr;
            }

            const { data, error: rpcError } = await supabase.rpc('verify_user_code', {
                code_input: cleanCode
            });

            if (rpcError) throw rpcError;

            if (data === true) {
                setSuccess(true);
                await manual_sync({ force: true });
                setTimeout(() => window.location.reload(), 1200);
            } else {
                setError("رمز توثيق رقم الهاتف غير صحيح. يرجى المحاولة مرة أخرى.");
            }
        } catch (err: any) {
            console.error("Verification error:", err);
            setError(err.message || "حدث خطأ أثناء توثيق رقم الهاتف.");
        } finally {
            setLoading(false);
        }
    };

    if (success) {
        return (
            <div className="flex items-center justify-center min-h-screen bg-green-50" dir="rtl">
                <div className="text-center p-8 bg-white rounded-2xl shadow-lg max-w-md mx-4">
                    <CheckCircleIcon className="w-16 h-16 text-green-500 mx-auto mb-4" />
                    <h1 className="text-2xl font-bold text-green-800">تم توثيق رقم الهاتف بنجاح!</h1>
                    <p className="text-gray-600 mt-2 text-sm">حسابك جاهز الآن للانتقال إلى الاشتراك المدفوع. جاري التحديث...</p>
                </div>
            </div>
        );
    }

    return (
        <div className="flex items-center justify-center min-h-screen bg-gray-100 p-4" dir="rtl">
            <div className="w-full max-w-md p-8 bg-white rounded-2xl shadow-md">
                <div className="text-center mb-6">
                    <h1 className="text-2xl font-bold text-gray-800">توثيق رقم الهاتف</h1>
                    <p className="text-gray-600 mt-2 text-sm leading-relaxed">
                        أدخل رمز التوثيق المكوّن من 6 أرقام الذي استلمته من إدارة المنصة عبر واتساب. توثيق رقم الهاتف شرط للانتقال إلى الاشتراك المدفوع وليس شرطاً لبدء الفترة التجريبية المجانية.
                    </p>
                </div>

                {error && (
                    <div className="mb-4 p-3 bg-red-100 text-red-700 rounded-lg text-sm text-center font-semibold">
                        {error}
                    </div>
                )}

                <form onSubmit={handleVerify} className="space-y-6">
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">رمز توثيق رقم الهاتف</label>
                        <input
                            type="text"
                            inputMode="numeric"
                            dir="ltr"
                            value={code}
                            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            className="w-full p-3 text-center text-2xl tracking-widest border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                            placeholder="000000"
                            maxLength={6}
                            required
                        />
                    </div>

                    <button
                        type="submit"
                        disabled={loading || code.length !== 6}
                        className="w-full py-2.5 px-4 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                        {loading ? 'جاري التحقق...' : 'تأكيد وتوثيق رقم الهاتف'}
                    </button>
                </form>

                <div className="mt-8 border-t pt-4 text-center">
                    <button
                        onClick={onLogout}
                        className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-red-600 transition-colors"
                    >
                        <PowerIcon className="w-4 h-4" />
                        <span>تسجيل الخروج</span>
                    </button>
                </div>
            </div>
        </div>
    );
};

export default VerificationPage;