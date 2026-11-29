import { ThemeSelector } from "@/components/ThemeSelector";

const Page = () => (
  <section className="panel settings-section">
    <h2>Appearance</h2>
    <div className="setting">
      <span className="setting-name">Theme</span>
      <ThemeSelector />
    </div>
  </section>
);

export default Page;
