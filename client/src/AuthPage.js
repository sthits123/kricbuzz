import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from 'react';
import { api } from './api';
export function AuthPage({ onAuthenticated, onBrowseAsGuest }) {
    const [mode, setMode] = useState('login');
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState(null);
    const [submitting, setSubmitting] = useState(false);
    async function submit(event) {
        event.preventDefault();
        setError(null);
        setSubmitting(true);
        try {
            const auth = mode === 'login'
                ? await api.login({ email, password })
                : await api.signup({ email, password, name });
            onAuthenticated(auth);
        }
        catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Unable to authenticate');
        }
        finally {
            setSubmitting(false);
        }
    }
    return (_jsxs("main", { className: "auth-page", children: [_jsxs("section", { className: "auth-card", "aria-labelledby": "auth-title", children: [_jsxs("a", { className: "brand", href: "/", "aria-label": "Krikbuzz Live home", children: [_jsx("span", { className: "brand-mark", children: "K" }), _jsxs("span", { children: ["Krikbuzz", _jsx("span", { className: "brand-light", children: " Live" })] })] }), _jsx("p", { className: "eyebrow", children: "EVERY BALL. EVERY MOMENT." }), _jsx("h1", { id: "auth-title", children: mode === 'login' ? 'Welcome back' : 'Join the match' }), _jsx("p", { className: "auth-copy", children: "Sign in to predict, chat, and ask questions while the game unfolds." }), _jsxs("div", { className: "auth-tabs", role: "tablist", "aria-label": "Authentication", children: [_jsx("button", { type: "button", role: "tab", "aria-selected": mode === 'login', className: mode === 'login' ? 'selected' : '', onClick: () => { setMode('login'); setError(null); }, children: "Log in" }), _jsx("button", { type: "button", role: "tab", "aria-selected": mode === 'signup', className: mode === 'signup' ? 'selected' : '', onClick: () => { setMode('signup'); setError(null); }, children: "Create account" })] }), _jsxs("form", { className: "auth-form", onSubmit: submit, children: [mode === 'signup' && (_jsxs("label", { children: ["Name", _jsx("input", { autoComplete: "name", required: true, value: name, onChange: (event) => setName(event.target.value), maxLength: 100 })] })), _jsxs("label", { children: ["Email", _jsx("input", { type: "email", autoComplete: "email", required: true, value: email, onChange: (event) => setEmail(event.target.value) })] }), _jsxs("label", { children: ["Password", _jsx("input", { type: "password", autoComplete: mode === 'login' ? 'current-password' : 'new-password', required: true, value: password, onChange: (event) => setPassword(event.target.value) })] }), error && _jsx("p", { className: "form-error", role: "alert", children: error }), _jsx("button", { className: "button button-primary auth-submit", disabled: submitting, children: submitting ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account' })] }), _jsx("button", { className: "text-button browse-button", type: "button", onClick: onBrowseAsGuest, children: "Browse matches without signing in" })] }), _jsxs("div", { className: "auth-aside", "aria-hidden": "true", children: [_jsx("div", { className: "aside-orbit orbit-one" }), _jsx("div", { className: "aside-orbit orbit-two" }), _jsx("div", { className: "aside-ball", children: "\u25CF" }), _jsx("p", { className: "aside-kicker", children: "LIVE FROM THE CREASE" }), _jsxs("p", { className: "aside-quote", children: ["The next ball", _jsx("br", {}), "could change everything."] }), _jsx("span", { className: "aside-caption", children: "Follow the story, one delivery at a time." })] })] }));
}
