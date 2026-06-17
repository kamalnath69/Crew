import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { api, normalizeUser, tokenStore, User } from "../lib/api";
import { drainOfflineSocialQueue } from "../lib/offlineSocial";
import { registerForPushAndSendToServer } from "../lib/push";

export type AuthErrorPayload = {
  message: string;
  code?: string;
  email?: string;
};

type RegisterPayload = {
  email: string;
  password: string;
  name: string;
  username: string;
};

export type RegisterResult = {
  ok: boolean;
  email: string;
  requires_verification: boolean;
  message: string;
};

type AuthState = {
  user: User | null;
  loading: boolean;
  initialized: boolean;
  error: string | null;
  pendingVerificationEmail: string | null;
  pendingTwoFactorEmail: string | null;
};

const initialState: AuthState = {
  user: null,
  loading: true,
  initialized: false,
  error: null,
  pendingVerificationEmail: null,
  pendingTwoFactorEmail: null,
};

function getErrorPayload(error: unknown): AuthErrorPayload {
  if (typeof error === "object" && error && "response" in error) {
    const response = (
      error as {
        response?: { data?: { detail?: unknown } };
      }
    ).response;
    if (typeof response?.data?.detail === "string") {
      return { message: response.data.detail };
    }
    if (
      response?.data?.detail &&
      typeof response.data.detail === "object" &&
      "message" in response.data.detail
    ) {
      const detail = response.data.detail as {
        message?: unknown;
        code?: unknown;
        email?: unknown;
      };
      return {
        message: typeof detail.message === "string" ? detail.message : "Something went wrong",
        code: typeof detail.code === "string" ? detail.code : undefined,
        email: typeof detail.email === "string" ? detail.email : undefined,
      };
    }
  }
  if (error instanceof Error) {
    return { message: error.message };
  }
  if (typeof error === "string") {
    return { message: error };
  }
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") {
      return { message };
    }
  }
  return { message: "Something went wrong" };
}

export const bootstrapAuth = createAsyncThunk<User | null>(
  "auth/bootstrap",
  async () => {
    const token = await tokenStore.get();
    if (!token) {
      return null;
    }

    try {
      const { data } = await api.get<User>("/auth/me");
      await drainOfflineSocialQueue().catch(() => {});
      return normalizeUser(data);
    } catch {
      await tokenStore.clear();
      return null;
    }
  }
);

export const refreshCurrentUser = createAsyncThunk<User | null>(
  "auth/refresh",
  async (_, { dispatch }) => {
    const result = await dispatch(bootstrapAuth()).unwrap();
    return result;
  }
);

export const loginUser = createAsyncThunk<
  User,
  { email: string; password: string },
  { rejectValue: AuthErrorPayload }
>("auth/login", async ({ email, password }, { rejectWithValue }) => {
  try {
    const { data } = await api.post<{ token: string; user: User }>("/auth/login", {
      email,
      password,
    });
    await tokenStore.set(data.token);
    registerForPushAndSendToServer().catch(() => {});
    return normalizeUser(data.user);
  } catch (error) {
    return rejectWithValue(getErrorPayload(error));
  }
});

export const registerUser = createAsyncThunk<
  RegisterResult,
  RegisterPayload,
  { rejectValue: AuthErrorPayload }
>(
  "auth/register",
  async (body, { rejectWithValue }) => {
    try {
      const { data } = await api.post<RegisterResult>("/auth/register", body);
      return data;
    } catch (error) {
      return rejectWithValue(getErrorPayload(error));
    }
  }
);

export const verifyEmailCode = createAsyncThunk<
  User,
  { email: string; code: string },
  { rejectValue: AuthErrorPayload }
>("auth/verifyEmail", async ({ email, code }, { rejectWithValue }) => {
  try {
    const { data } = await api.post<{ token: string; user: User }>("/auth/verify-email/confirm", {
      email,
      code,
    });
    await tokenStore.set(data.token);
    registerForPushAndSendToServer().catch(() => {});
    return normalizeUser(data.user);
  } catch (error) {
    return rejectWithValue(getErrorPayload(error));
  }
});

export const completeTwoFactorLogin = createAsyncThunk<
  User,
  { email: string; code: string },
  { rejectValue: AuthErrorPayload }
>("auth/completeTwoFactorLogin", async ({ email, code }, { rejectWithValue }) => {
  try {
    const { data } = await api.post<{ token: string; user: User }>("/auth/two-factor/verify-login", {
      email,
      code,
    });
    await tokenStore.set(data.token);
    registerForPushAndSendToServer().catch(() => {});
    return normalizeUser(data.user);
  } catch (error) {
    return rejectWithValue(getErrorPayload(error));
  }
});

export const loginWithGoogleSession = createAsyncThunk<
  User,
  string,
  { rejectValue: AuthErrorPayload }
>("auth/loginWithGoogle", async (idToken, { rejectWithValue }) => {
  try {
    const { data } = await api.post<{ token: string; user: User }>("/auth/google", {
      id_token: idToken,
    });
    await tokenStore.set(data.token);
    registerForPushAndSendToServer().catch(() => {});
    return normalizeUser(data.user);
  } catch (error) {
    return rejectWithValue(getErrorPayload(error));
  }
});

export const logoutUser = createAsyncThunk("auth/logout", async () => {
  await tokenStore.clear();
});

const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    clearAuthError(state) {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(bootstrapAuth.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(bootstrapAuth.fulfilled, (state, action) => {
        state.user = action.payload;
        state.loading = false;
        state.initialized = true;
      })
      .addCase(bootstrapAuth.rejected, (state) => {
        state.user = null;
        state.loading = false;
        state.initialized = true;
      })
      .addCase(refreshCurrentUser.pending, (state) => {
        state.loading = true;
      })
      .addCase(refreshCurrentUser.fulfilled, (state, action) => {
        state.user = action.payload;
        state.loading = false;
        state.initialized = true;
      })
      .addCase(refreshCurrentUser.rejected, (state) => {
        state.loading = false;
      })
      .addCase(loginUser.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loginUser.fulfilled, (state, action) => {
        state.user = action.payload;
        state.loading = false;
        state.initialized = true;
        state.pendingVerificationEmail = null;
        state.pendingTwoFactorEmail = null;
      })
      .addCase(loginUser.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload?.message ?? "Login failed";
        if (action.payload?.code === "EMAIL_NOT_VERIFIED") {
          state.pendingVerificationEmail = action.payload?.email ?? state.pendingVerificationEmail;
        }
        if (action.payload?.code === "TWO_FACTOR_REQUIRED") {
          state.pendingTwoFactorEmail = action.payload?.email ?? null;
        }
      })
      .addCase(registerUser.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(registerUser.fulfilled, (state, action) => {
        state.loading = false;
        state.initialized = true;
        state.pendingVerificationEmail = action.payload.email;
      })
      .addCase(registerUser.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload?.message ?? "Registration failed";
      })
      .addCase(verifyEmailCode.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(verifyEmailCode.fulfilled, (state, action) => {
        state.user = action.payload;
        state.loading = false;
        state.initialized = true;
        state.pendingVerificationEmail = null;
        state.pendingTwoFactorEmail = null;
      })
      .addCase(verifyEmailCode.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload?.message ?? "Verification failed";
      })
      .addCase(completeTwoFactorLogin.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(completeTwoFactorLogin.fulfilled, (state, action) => {
        state.user = action.payload;
        state.loading = false;
        state.initialized = true;
        state.pendingTwoFactorEmail = null;
      })
      .addCase(completeTwoFactorLogin.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload?.message ?? "Two-step verification failed";
      })
      .addCase(loginWithGoogleSession.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loginWithGoogleSession.fulfilled, (state, action) => {
        state.user = action.payload;
        state.loading = false;
        state.initialized = true;
        state.pendingVerificationEmail = null;
        state.pendingTwoFactorEmail = null;
      })
      .addCase(loginWithGoogleSession.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload?.message ?? "Google login failed";
        if (action.payload?.code === "TWO_FACTOR_REQUIRED") {
          state.pendingTwoFactorEmail = action.payload?.email ?? null;
        }
      })
      .addCase(logoutUser.fulfilled, (state) => {
        state.user = null;
        state.loading = false;
        state.error = null;
        state.initialized = true;
        state.pendingVerificationEmail = null;
        state.pendingTwoFactorEmail = null;
      });
  },
});

export const { clearAuthError } = authSlice.actions;
export default authSlice.reducer;
