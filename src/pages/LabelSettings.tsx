import { LabelSettingsCard } from '../components/LabelSettingsCard';

export default function LabelSettingsPage() {
  return (
    <div className="page stack" style={{ maxWidth: 900 }}>
      <h1>Impressão de etiquetas</h1>
      <LabelSettingsCard />
    </div>
  );
}
