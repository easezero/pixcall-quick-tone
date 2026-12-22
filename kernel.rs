use std::arch::wasm32::*;
use std::sync::Mutex;

// One worker owns this buffer. JS writes lookup tables, then packed RGBA.
static INPUT: Mutex<Vec<u8>> = Mutex::new(Vec::new());

#[no_mangle]
pub fn reserve(bytes: usize) -> *mut u8 {
    let mut buf = INPUT.lock().unwrap();
    buf.resize(bytes, 0);
    buf.as_mut_ptr()
}

// Only the active preview retains detail. Full-resolution exports skip this cache.
static DETAIL: Mutex<Vec<v128>> = Mutex::new(Vec::new());
static BASE: Mutex<Vec<u8>> = Mutex::new(Vec::new());

#[no_mangle]
pub fn adjust(amount: f32, threshold: f32) {
    let mut input = INPUT.lock().unwrap();
    let base = BASE.lock().unwrap();
    let detail = DETAIL.lock().unwrap();
    let mask = f32x4_splat(threshold);
    let gain = f32x4_splat(amount);
    for ((pixel, original), &diff) in input[768..]
        .chunks_exact_mut(4)
        .zip(base.chunks_exact(4))
        .zip(detail.iter())
    {
        let rgb = f32x4(
            original[0] as f32,
            original[1] as f32,
            original[2] as f32,
            original[3] as f32,
        );
        let delta = v128_and(f32x4_ge(f32x4_abs(diff), mask), f32x4_mul(diff, gain));
        let result = i32x4_trunc_sat_f32x4(f32x4_nearest(f32x4_add(rgb, delta)));
        let narrow = i16x8_narrow_i32x4(result, result);
        pixel.copy_from_slice(
            &u32x4_extract_lane::<0>(u8x16_narrow_i16x8(narrow, narrow)).to_le_bytes(),
        );
    }
}

#[no_mangle]
pub fn filter(w: usize, h: usize, amount: f32, sigma: f32, threshold: f32, cache: bool) {
    let mut input = INPUT.lock().unwrap();
    let (lut, pixels) = input.split_at_mut(768);
    for p in pixels.chunks_exact_mut(4) {
        p[0] = lut[p[0] as usize];
        p[1] = lut[256 + p[1] as usize];
        p[2] = lut[512 + p[2] as usize];
    }
    if amount == 0.0 {
        return;
    }
    let mut detail = DETAIL.lock().unwrap();
    if cache {
        let mut base = BASE.lock().unwrap();
        base.clear();
        base.extend_from_slice(pixels);
        detail.clear();
        detail.reserve(w * h);
    }
    let n = (sigma * 3.).ceil() as usize;
    let len = n * 2 + 1;
    let weights: Vec<_> = (0..len)
        .map(|k| {
            let t = (k as f32 - n as f32) / sigma;
            f32x4_splat((-0.5 * t * t).exp())
        })
        .collect();
    let zero = f32x4_splat(0.);
    let mut rows = vec![zero; w * len];
    let mut src = vec![zero; w];
    let mut sums = vec![zero; w];
    // Premultiply alpha, then convolve all four channels in parallel.
    for row in 0..h + n {
        if row < h {
            for (dst, p) in src.iter_mut().zip(pixels[row * w * 4..].chunks_exact(4)) {
                *dst = f32x4_mul(
                    f32x4(p[0] as f32, p[1] as f32, p[2] as f32, 1.),
                    f32x4_splat(p[3] as f32),
                );
            }
            for x in 0..w {
                let mut sum = zero;
                for i in x.saturating_sub(n)..w.min(x + n + 1) {
                    sum = f32x4_add(sum, f32x4_mul(src[i], weights[i + n - x]));
                }
                rows[row % len * w + x] = sum;
            }
        }
        if row < n {
            continue;
        }
        let y = row - n;
        sums.fill(zero);
        for j in y.saturating_sub(n)..h.min(row + 1) {
            let weight = weights[j + n - y];
            let start = j % len * w;
            for (sum, v) in sums.iter_mut().zip(&rows[start..start + w]) {
                *sum = f32x4_add(*sum, f32x4_mul(*v, weight));
            }
        }
        for (sum, p) in sums.iter().zip(pixels[y * w * 4..].chunks_exact_mut(4)) {
            if p[3] == 0 {
                if cache {
                    detail.push(zero);
                }
                continue;
            }
            let blurred = f32x4_div(*sum, f32x4_splat(f32x4_extract_lane::<3>(*sum)));
            let rgb = [
                f32x4_extract_lane::<0>(blurred),
                f32x4_extract_lane::<1>(blurred),
                f32x4_extract_lane::<2>(blurred),
            ];
            if cache {
                detail.push(f32x4(
                    p[0] as f32 - rgb[0],
                    p[1] as f32 - rgb[1],
                    p[2] as f32 - rgb[2],
                    0.,
                ));
            }
            for c in 0..3 {
                let diff = p[c] as f32 - rgb[c];
                if diff.abs() >= threshold {
                    p[c] = (p[c] as f32 + amount * diff).round_ties_even() as u8;
                }
            }
        }
    }
}
