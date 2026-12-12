export interface Query {
  id: string;
  title: string;
  script: string;
  input?: string;
  optional?: boolean;
  action?: boolean;
}
