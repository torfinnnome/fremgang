export type Activity = {
  id: number;
  name: string;
  target_count: number;
};

export type TrainingEvent = {
  id: number;
  activity_id: number;
  count: number;
  timestamp: string;
};
