"""Frequency-domain diagnostics for changing texture on source-selected flat tiles."""

import itertools

import numpy as np
from scipy.fft import fft2

from .common import planes, table

N = 64
h = np.hanning(N).astype("f")
win = h[:, None] * h[None, :]
p = np.arange(N, dtype="f") - 31.5
f = np.fft.fftfreq(N)
r = np.hypot(f[:, None], f[None, :])
edges = np.arange(4, 33, 2) / N
masks = np.stack(
    [((r >= lo) & (r < hi)).reshape(-1) for lo, hi in itertools.pairwise(edges)]
).astype("f")
norm = N * N * (win**2).sum()


def fft(x):
    # Reject the DC term and linear ramps before windowing.
    a = x.astype("f")
    a -= a.mean((-1, -2), keepdims=True)
    for axis in [-1, -2]:
        coord = p if axis == -1 else p[:, None]
        a -= ((a * coord).sum((-1, -2), keepdims=True) / (N * (p * p).sum())) * coord
    return fft2(a * win, workers=3)


def stats(a, b):
    # Compare changing texture and track the stationary component separately.
    def band(x, y):
        e = (x.real * y.real + x.imag * y.imag).sum(axis=(0, 1))
        return (masks * e.reshape(-1)).sum(1, dtype="d") / (
            norm * x.shape[1] * x.shape[0]
        )

    def energy(x):
        return band(x, x)[2:].sum()

    def raw(x, y):
        return band(x, y)[2:].sum()

    def lags(z):
        # Raw lags avoid short-window temporal centering bias. Static detail contributes.
        zz = z[:, :, (r >= 0.125) & (r < 0.5)].reshape(len(z), -1)
        gram = (zz @ zz.conj().T).real.astype("d")
        d = gram.diagonal()
        return [
            gram.diagonal(k).sum() / np.sqrt(d[k:].sum() * d[:-k].sum())
            if d[k:].sum() * d[:-k].sum() > 1e-8
            else np.nan
            for k in (1, 2, 4, 8)
        ]

    ax = a.mean(0, keepdims=True)
    by = b.mean(0, keepdims=True)
    if energy(a) < 1e-10:
        raise ValueError("No reference texture")
    raw_r = np.sqrt(energy(b) / energy(a))
    raw_g = raw(a, b) / energy(a)
    la, lb = lags(a), lags(b)
    x, y = a - ax, b - by
    s, t = band(x, x), band(y, y)
    v = s[2:].sum()
    q = t[2:].sum()
    if v < 1e-8:
        raise ValueError("No changing reference texture")

    def ratio(l, u):
        return np.sqrt(t[l:u].sum() / s[l:u].sum()) if s[l:u].sum() > 1e-10 else np.nan

    def profile(z):
        return z[2:] / z[2:].sum()

    def axial(z):
        e = (z.real**2 + z.imag**2).sum((0, 1), dtype="d")
        use = (r >= 0.125) & (r < 0.5)
        return (
            e[use & (np.minimum(abs(f[:, None]), abs(f[None, :])) < 0.03125)].sum()
            / e[use].sum()
        )

    g = raw(x, y) / v
    return dict(
        src_rms=np.sqrt(v),
        out_rms=np.sqrt(q),
        strength=ratio(2, None),
        coarse=ratio(0, 2),
        mid=ratio(2, 6),
        fine=ratio(6, None),
        shape_tv=abs(profile(s) - profile(t)).sum() / 2 if q > v * 1e-10 else np.nan,
        gain=g,
        residual_power=max(0, q / v - g * g),
        static_error=np.sqrt(energy(by - ax) / v),
        raw_strength=raw_r,
        raw_gain=raw_g,
        src_axis=axial(x),
        out_axis=axial(y) if q > v * 1e-10 else np.nan,
        **{
            f"{name}_lag{k}": val
            for name, l in [("src", la), ("out", lb)]
            for k, val in zip((1, 2, 4, 8), l)
        },
    )


def areas(video, w, h, original):
    if video.get("regions"):
        if (w, h) != original:
            raise ValueError("Annotated grain regions require source resolution")
        for area in video["regions"].split("|"):
            x, y, width, height = map(int, area.split(":"))
            if (
                min(x, y) < 0
                or min(width, height) < N
                or x + width > w
                or y + height > h
            ):
                raise ValueError(area)
            yield x, y, width, height
    else:
        yield 0, 0, w, h


def registration(a, b):
    # Compare zero shift to nearby spatiotemporal offsets. Avoid interpreting noise as a shift.
    x = a.astype("f")
    y = b.astype("f")
    x -= x.mean(0)
    y -= y.mean(0)
    x = x[1:-1, :, 1:-1, 1:-1]
    denom = (x * x).sum()
    if denom < 1e-6:
        return "indeterminate"
    scores = {}
    for dt, dy, dx in [
        (0, 0, 0),
        (1, 0, 0),
        (-1, 0, 0),
        (0, 1, 0),
        (0, -1, 0),
        (0, 0, 1),
        (0, 0, -1),
    ]:
        scores[dt, dy, dx] = (
            x * y[1 + dt : len(y) - 1 + dt, :, 1 + dy : N - 1 + dy, 1 + dx : N - 1 + dx]
        ).sum() / denom
    if max(scores.values()) < 0.01:
        return "indeterminate"
    return "aligned" if max(scores, key=scores.get) == (0, 0, 0) else "possible shift"


def grain(ref, dist, directory, video, w, h, n, original):
    src, out = planes(ref, w, h), planes(dist, w, h)
    first = int(video.get("first_frame") or 0)
    end = first + int(video.get("frames") or n - first)
    if first < 0 or end > n or end - first < 10:
        raise ValueError("Invalid grain frame range")
    rows = []
    total = 0
    spectra = []
    for region, (x, y, width, height) in enumerate(areas(video, w, h, original)):
        yy, xx = np.indices((height // N, width // N))
        # Sample across the region, bounding FFT workspace for 4K.
        iy, ix = np.where((yy + xx) % 2 == 0)
        idx = np.linspace(0, len(iy) - 1, min(56, len(iy)), dtype=int)
        ys = y + iy[idx, None, None] * N + np.arange(N)[:, None]
        xs = x + ix[idx, None, None] * N + np.arange(N)
        for start in range(first, end - 9, 30):
            stop = min(end, start + 30)
            a = src[start:stop, ys, xs]
            smooth = a.reshape(len(a), -1, 8, 8, 8, 8).mean((3, 5))
            keep = (smooth.std((2, 3)).max(0) < 7) & (smooth.mean((2, 3)).std(0) < 4)
            total += len(keep)
            if not keep.any():
                continue
            a = a[:, keep]
            b = out[start:stop, ys[keep], xs[keep]]
            u, v = fft(a), fft(b)
            if np.abs(u - u.mean(0)).mean() < 1e-5:
                continue
            metrics = stats(u, v)
            rows.append(
                dict(
                    start=start,
                    frames=len(a),
                    region=region,
                    count=int(keep.sum()),
                    luma=float(a.mean()),
                    registration=registration(a, b),
                    **{
                        k: float(val) if np.isfinite(val) else None
                        for k, val in metrics.items()
                    },
                )
            )

            def spectrum(z):
                power = (np.abs(z - z.mean(0)) ** 2).mean((0, 1))
                return (masks * power.reshape(-1)).sum(1) / norm

            spectra.append([spectrum(u), spectrum(v)])
    if not rows:
        return {
            "coverage": 0,
            "grainStatus": "Insufficient flat, changing source texture",
        }
    table(directory / "grain.csv", rows)
    s, t = np.mean(spectra, axis=0)
    table(
        directory / "spectrum.csv",
        [{"frequency": lo, "source": a, "proxy": b} for lo, a, b in zip(edges, s, t)],
    )
    summary = {}
    for k in metrics:
        values = [row[k] for row in rows if row[k] is not None]
        if values:
            summary[k] = float(np.mean(values))
    summary.update(
        coverage=sum(row["count"] for row in rows) / total,
        windows=len(rows),
        grainStatus=", ".join(sorted({row["registration"] for row in rows})),
    )
    return summary
