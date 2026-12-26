// The settings of the API, read by the models.
export interface Settings {
  pageSize: int;
  label: string;
}

export const settings: Settings = { pageSize: 2, label: "City library" };
