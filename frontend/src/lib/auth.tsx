import React, { useCallback, useEffect, useMemo } from "react";
import { Provider } from "react-redux";
import { api, setAuthFailureHandler } from "./api";
import { ensurePublishedChatKey } from "./chatE2EE";
import { apiSlice } from "../store/apiSlice";
import { store } from "../store/store";
import {
  bootstrapAuth,
  completeTwoFactorLogin as completeTwoFactorLoginAction,
  loginUser,
  loginWithGoogleSession as loginWithGoogleSessionAction,
  logoutUser,
  refreshCurrentUser,
  registerUser,
  RegisterResult,
  verifyEmailCode as verifyEmailCodeAction,
} from "../store/authSlice";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { User } from "./api";

type AuthApi = {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (body: { email: string; password: string; name: string; username: string }) => Promise<RegisterResult>;
  verifyEmail: (email: string, code: string) => Promise<void>;
  resendVerification: (email: string) => Promise<string>;
  requestPasswordReset: (email: string) => Promise<string>;
  resetPassword: (email: string, code: string, newPassword: string) => Promise<string>;
  completeTwoFactorLogin: (email: string, code: string) => Promise<void>;
  resendTwoFactorLogin: (email: string) => Promise<string>;
  loginWithGoogleSession: (idToken: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
};

function AuthBootstrap({ children }: { children: React.ReactNode }) {
  const dispatch = useAppDispatch();
  const user = useAppSelector((state) => state.auth.user);

  useEffect(() => {
    dispatch(bootstrapAuth());
  }, [dispatch]);

  useEffect(() => {
    setAuthFailureHandler(async () => {
      await dispatch(logoutUser()).unwrap();
      dispatch(apiSlice.util.resetApiState());
    });
    return () => {
      setAuthFailureHandler(null);
    };
  }, [dispatch]);

  useEffect(() => {
    ensurePublishedChatKey(user).catch(() => {});
  }, [user]);

  return <>{children}</>;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  return (
    <Provider store={store}>
      <AuthBootstrap>{children}</AuthBootstrap>
    </Provider>
  );
}

export function useAuth(): AuthApi {
  const dispatch = useAppDispatch();
  const { user, loading } = useAppSelector((state) => state.auth);

  const login = useCallback(async (email: string, password: string) => {
    await dispatch(loginUser({ email, password })).unwrap();
  }, [dispatch]);

  const register = useCallback(
    async (body: { email: string; password: string; name: string; username: string }) => {
      return await dispatch(registerUser(body)).unwrap();
    },
    [dispatch]
  );

  const verifyEmail = useCallback(async (email: string, code: string) => {
    await dispatch(verifyEmailCodeAction({ email, code })).unwrap();
  }, [dispatch]);

  const resendVerification = useCallback(async (email: string) => {
    const { data } = await api.post<{ message: string }>("/auth/verify-email/request", { email });
    return data.message;
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    const { data } = await api.post<{ message: string }>("/auth/forgot-password", { email });
    return data.message;
  }, []);

  const resetPassword = useCallback(async (email: string, code: string, newPassword: string) => {
    const { data } = await api.post<{ message: string }>("/auth/reset-password", {
      email,
      code,
      new_password: newPassword,
    });
    return data.message;
  }, []);

  const completeTwoFactorLogin = useCallback(async (email: string, code: string) => {
    await dispatch(completeTwoFactorLoginAction({ email, code })).unwrap();
  }, [dispatch]);

  const resendTwoFactorLogin = useCallback(async (email: string) => {
    const { data } = await api.post<{ message: string }>("/auth/two-factor/resend-login", { email });
    return data.message;
  }, []);

  const loginWithGoogleSession = useCallback(async (idToken: string) => {
    await dispatch(loginWithGoogleSessionAction(idToken)).unwrap();
  }, [dispatch]);

  const logout = useCallback(async () => {
    await api.post("/auth/logout").catch(() => {});
    await dispatch(logoutUser()).unwrap();
  }, [dispatch]);

  const refresh = useCallback(async () => {
    await dispatch(refreshCurrentUser()).unwrap();
  }, [dispatch]);

  return useMemo(() => ({
    user,
    loading,
    login,
    register,
    verifyEmail,
    resendVerification,
    requestPasswordReset,
    resetPassword,
    completeTwoFactorLogin,
    resendTwoFactorLogin,
    loginWithGoogleSession,
    logout,
    refresh,
  }), [
    user,
    loading,
    login,
    register,
    verifyEmail,
    resendVerification,
    requestPasswordReset,
    resetPassword,
    completeTwoFactorLogin,
    resendTwoFactorLogin,
    loginWithGoogleSession,
    logout,
    refresh,
  ]);
}
