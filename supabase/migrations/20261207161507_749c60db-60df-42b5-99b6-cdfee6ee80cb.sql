INSERT INTO public.safety_control_categories (name, description, frequency_months, color_code)
SELECT v.name, v.description, v.frequency_months, v.color_code
FROM (VALUES
  ('Harnais', 'Contrôle des harnais et lignes de vie (étiquette, coutures, mousquetons)', 12, '#14b8a6'),
  ('Gilets de sauvetage', 'Contrôle des gilets de sauvetage et auto-gonflants (cartouches, dates de révision)', 12, '#ec4899')
) AS v(name, description, frequency_months, color_code)
WHERE NOT EXISTS (
  SELECT 1 FROM public.safety_control_categories s WHERE lower(s.name) = lower(v.name)
);