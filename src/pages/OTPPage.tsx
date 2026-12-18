import { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import { useNavigate, useLocation } from 'react-router-dom';
import { ShieldCheck, LogOut, AlertCircle, CheckCircle2 } from 'lucide-react';
import { motion } from 'motion/react';

export default function OTPPage() {
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const message = location.state?.message || 'يرجى تأكيد رقم الجوال للمتابعة. يرجى التواصل مع الإدارة للحصول على كود التحقق.';

  const handleChange = (index: number, value: string) => {
    if (value.length > 1) return;
    const newOtp = [...otp];
    newOtp[index] = value;
    setOtp(newOtp);

    // Auto-focus next input
    if (value && index < 5) {
      const nextInput = document.getElementById(`otp-${index + 1}`);
      nextInput?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      const prevInput = document.getElementById(`otp-${index - 1}`);
      prevInput?.focus();
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    const otpCode = otp.join('');
    if (otpCode.length < 6) {
      setError('يرجى إدخال الكود كاملاً');
      setLoading(false);
      return;
    }

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('المستخدم غير مسجل');

      // Verify the code against the profiles table
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('verification_code')
        .eq('id', user.id)
        .single();

      if (profileError) throw profileError;

      if (profile?.verification_code === otpCode) {
        // Update profile to verified
        const { error: updateError } = await supabase
          .from('profiles')
          .update({ mobile_verified: true })
          .eq('id', user.id);

        if (updateError) throw updateError;

        setSuccess(true);
        setTimeout(() => {
          navigate('/dashboard');
        }, 1500);
      } else {
        setError('الكود غير صحيح. يرجى التأكد من الإدارة.');
      }
    } catch (err: any) {
      setError(err.message || 'حدث خطأ أثناء التحقق');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4" dir="rtl">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="max-w-md w-full bg-white rounded-3xl shadow-2xl p-8 border border-slate-100"
      >
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-amber-100 rounded-2xl mb-4">
            <ShieldCheck className="w-8 h-8 text-amber-600" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">تأكيد رقم الجوال</h1>
          <p className="text-slate-500 mt-2 leading-relaxed">{message}</p>
        </div>

        <form onSubmit={handleVerify} className="space-y-8">
          <div className="flex justify-center gap-2" dir="ltr">
            {otp.map((digit, idx) => (
              <input
                key={idx}
                id={`otp-${idx}`}
                type="text"
                inputMode="numeric"
                maxLength={1}
                value={digit}
                onChange={(e) => handleChange(idx, e.target.value)}
                onKeyDown={(e) => handleKeyDown(idx, e)}
                className="w-12 h-14 text-center text-2xl font-bold rounded-xl border border-slate-200 focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none transition-all bg-slate-50"
              />
            ))}
          </div>

          {error && (
            <div className="p-4 rounded-xl bg-red-50 text-red-800 border border-red-200 flex items-center gap-3">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <p className="text-sm">{error}</p>
            </div>
          )}

          {success && (
            <div className="p-4 rounded-xl bg-green-50 text-green-800 border border-green-200 flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <p className="text-sm">تم التحقق بنجاح! جاري التحويل...</p>
            </div>
          )}

          <div className="space-y-3">
            <button 
              type="submit" 
              disabled={loading || success}
              className="w-full bg-slate-900 hover:bg-slate-800 disabled:bg-slate-700 text-white font-bold py-4 rounded-xl transition-all flex items-center justify-center gap-2 shadow-lg shadow-slate-200"
            >
              {loading ? 'جاري التحقق...' : 'تأكيد الكود'}
            </button>
            
            <button 
              type="button"
              onClick={handleLogout}
              className="w-full bg-white hover:bg-slate-50 text-slate-600 font-bold py-4 rounded-xl transition-all flex items-center justify-center gap-2 border border-slate-200"
            >
              <LogOut className="w-5 h-5" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}
