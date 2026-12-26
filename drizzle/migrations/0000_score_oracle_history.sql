CREATE TABLE public.predictions (id uuid PRIMARY KEY, user_id uuid NOT NULL, match_id text, home_team text NOT NULL, away_team text NOT NULL, league text NOT NULL DEFAULT '', predicted_score text NOT NULL, confidence numeric NOT NULL, input_odds jsonb NOT NULL, full_analysis jsonb NOT NULL, actual_result text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.user_preferences (user_id uuid PRIMARY KEY, settings jsonb NOT NULL DEFAULT '{}', favorites jsonb NOT NULL DEFAULT '[]', updated_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT,INSERT,UPDATE,DELETE ON public.predictions, public.user_preferences TO authenticated;
GRANT ALL ON public.predictions, public.user_preferences TO service_role;
ALTER TABLE public.predictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
CREATE POLICY predictions_owner ON public.predictions FOR ALL TO authenticated USING (user_id=(select auth.uid())) WITH CHECK (user_id=(select auth.uid()));
CREATE POLICY preferences_owner ON public.user_preferences FOR ALL TO authenticated USING (user_id=(select auth.uid())) WITH CHECK (user_id=(select auth.uid()));
CREATE INDEX predictions_owner_time ON public.predictions(user_id, created_at DESC);