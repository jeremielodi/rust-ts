// The user that authenticate sets on each request.
export interface AuthUser {
  id: int;
  name: string;
  role: string;
}

// The fields that middleware sets on Express's Request, for every file.
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
