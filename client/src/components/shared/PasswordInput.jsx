import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export default function PasswordInput({
  className = '',
  defaultShow = false,
  autoComplete = 'new-password',
  disableAutofill = false,
  style,
  ...props
}) {
  const [showPassword, setShowPassword] = useState(defaultShow);

  return (
    <div className="relative w-full">
      <input
        type={disableAutofill ? 'text' : showPassword ? 'text' : 'password'}
        autoComplete={disableAutofill ? 'off' : autoComplete}
        spellCheck={disableAutofill ? false : props.spellCheck}
        data-lpignore={disableAutofill ? 'true' : undefined}
        data-1p-ignore={disableAutofill ? 'true' : undefined}
        data-bwignore={disableAutofill ? 'true' : undefined}
        style={
          disableAutofill
            ? { ...style, WebkitTextSecurity: showPassword ? 'none' : 'disc' }
            : style
        }
        className={`${className} pr-10`}
        {...props}
      />
      <button
        type="button"
        onClick={() => setShowPassword(!showPassword)}
        className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-300 transition-colors focus:outline-none"
        aria-label={showPassword ? 'Hide password' : 'Show password'}
      >
        {showPassword ? (
          <EyeOff className="w-4 h-4" />
        ) : (
          <Eye className="w-4 h-4" />
        )}
      </button>
    </div>
  );
}
