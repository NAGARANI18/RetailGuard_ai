export function MetricCard({
  value,
  label,
  danger = false,
  warning = false,
}) {
  return (
    <div
      className={`metric-card ${
        danger
          ? "danger"
          : ""
      } ${
        warning
          ? "warning"
          : ""
      }`}
    >

      <strong>
        {value}
      </strong>

      <span>
        {label}
      </span>

    </div>
  );
}


// =========================================================
// PANEL TITLE
// =========================================================

export function PanelTitle({
  title,
}) {
  return (
    <div className="panel-title">

      <h3>
        {title}
      </h3>

    </div>
  );
}


// =========================================================
// DONUT
// =========================================================

export function DonutChart({
  items,
  cleanMode = false,
}) {
  const total =
    items.reduce(
      (sum, item) =>
        sum +
        Number(
          item.count || 0
        ),
      0
    );


  if (total === 0) {
    return (
      <div className="donut empty-donut">

        <div>
          0
        </div>

      </div>
    );
  }


  const segments = items.map((item, index) => {
    const count = Number(item.count || 0);
    const startCount = items
      .slice(0, index)
      .reduce((sum, entry) => sum + Number(entry.count || 0), 0);
    const start = (startCount / total) * 360;
    const end = ((startCount + count) / total) * 360;

    return `${donutColor(index, cleanMode)} ${start}deg ${end}deg`;
  });


  return (
    <div
      className="donut"
      style={{
        background:
          `conic-gradient(${segments.join(
            ", "
          )})`,
      }}
    >

      <div>
        {total.toLocaleString()}
      </div>

    </div>
  );
}


// =========================================================
// DOWNLOAD CARD
// =========================================================

export function DownloadCard({
  title,
  description,
  rows,
  button,
  type,
  onDownload,
}) {
  return (
    <div className={`download-card ${type}`}>

      <h3>
        {title}
      </h3>


      <p>
        {description}
      </p>


      <div className="download-rows">

        Rows:{" "}

        <strong>
          {Number(
            rows || 0
          ).toLocaleString()}
        </strong>

      </div>


      <button
        className={`download-button ${type}`}
        onClick={
          onDownload
        }
      >
        {button}
      </button>

    </div>
  );
}


// =========================================================
// EMPTY STATE
// =========================================================

export function EmptyState({
  icon,
  title,
  description,
  button,
  onClick,
}) {
  return (
    <div className="empty-state-page">

      <div className="empty-large-icon">
        {icon}
      </div>


      <h2>
        {title}
      </h2>


      <p>
        {description}
      </p>


      <button
        className="primary-green-button"
        onClick={
          onClick
        }
      >
        {button}
      </button>

    </div>
  );
}


// =========================================================
// COLORS
// =========================================================

function donutColor(
  index,
  cleanMode
) {
  if (cleanMode) {
    return index === 0
      ? "#25d879"
      : "#f6a23c";
  }


  const colors = [
    "#ffc42e",
    "#24d879",
    "#f06c38",
    "#e84747",
    "#71809a",
  ];


  return colors[
    index %
      colors.length
  ];
}

