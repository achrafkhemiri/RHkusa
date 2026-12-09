export interface AuthenticatedUser {
  id: string;
  email: string;
  roles: string[];
  permissions: string[];
}

export interface AuthResponse {
  accessToken: string;
  user: AuthenticatedUser;
}

export interface LoginCredentials {
  email: string;
  password: string;
}
