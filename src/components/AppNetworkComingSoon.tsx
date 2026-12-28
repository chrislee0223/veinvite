import { NETWORK_COPY } from '@/lib/i18n/networkCopy';
import type { Locale, SupportedLocale } from '@/lib/i18n/locales';

export function AppNetworkComingSoon({ locale }: { locale: Locale }) {
  const t = NETWORK_COPY[locale as SupportedLocale];

  return (
    <section className="networkPage">
      <div className="networkCard">
        <div className="networkVisual" aria-hidden="true">
          <span className="node root" />
          <span className="node left" />
          <span className="node right" />
          <span className="line leftLine" />
          <span className="line rightLine" />
        </div>
        <span className="status">{t.status}</span>
        <h1>{t.title}</h1>
        <p>{t.description}</p>
      </div>

      <style jsx>{`
        .networkPage {
          width:min(100%,520px);
          margin:0 auto;
          padding-bottom:12px;
        }
        .networkCard {
          min-height:420px;
          padding:42px 26px;
          display:flex;
          flex-direction:column;
          align-items:center;
          justify-content:center;
          box-sizing:border-box;
          border:1px solid var(--gx-line);
          border-radius:28px;
          background:
            transparent;
          text-align:center;
        }
        .networkVisual {
          position:relative;
          width:126px;
          height:86px;
          margin-bottom:22px;
        }
        .node {
          position:absolute;
          z-index:2;
          width:24px;
          height:24px;
          border:2px solid var(--gx-gold-edge);
          border-radius:50%;
          background:var(--gx-bg);
          box-shadow:none;
        }
        .node.root { top:0; left:50%; transform:translateX(-50%); background:var(--gx-gold); border-color:var(--gx-gold-edge); }
        .node.left { left:14px; bottom:0; }
        .node.right { right:14px; bottom:0; }
        .line {
          position:absolute;
          z-index:1;
          top:23px;
          width:64px;
          height:2px;
          background:var(--gx-line);
          transform-origin:0 50%;
        }
        .leftLine { left:61px; transform:rotate(136deg); }
        .rightLine { left:65px; transform:rotate(44deg); }
        .status {
          padding:6px 10px;
          border:1px solid var(--gx-line);
          border-radius:999px;
          background:transparent;
          color:var(--gx-gold-text);
          font-size:.62rem;
          font-weight:950;
          letter-spacing:.08em;
        }
        h1 {
          max-width:430px;
          margin:16px 0 0;
          color:var(--gx-ink);
          font-size:clamp(1.7rem,7vw,2.35rem);
          line-height:1.08;
          letter-spacing:-.045em;
          text-wrap:balance;
          overflow-wrap:anywhere;
        }
        p {
          max-width:430px;
          margin:14px 0 0;
          color:var(--gx-dim);
          font-size:.82rem;
          line-height:1.65;
          overflow-wrap:anywhere;
        }
        @media (max-width:420px) {
          .networkCard {
            min-height:390px;
            padding:34px 20px;
            border-radius:24px;
          }
        }
      `}</style>
    </section>
  );
}
