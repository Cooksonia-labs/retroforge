// Brick or poured concrete in world space, so boxes of any size tile correctly.
// Rain-darkened, grimed at the base, with run-off streaks that are glossier.
shader_type spatial;
#include "res://shaders/noise.gdshaderinc"
#include "res://shaders/bevel.gdshaderinc"
instance uniform vec3 half_size = vec3(0.0);

uniform int mode = 0; // 0 brick, 1 concrete
uniform vec3 col_a : source_color = vec3(0.30, 0.13, 0.09);
uniform vec3 col_b : source_color = vec3(0.20, 0.09, 0.07);
uniform vec3 mortar_col : source_color = vec3(0.17, 0.16, 0.15);
uniform float wet : hint_range(0.0, 1.0) = 0.6;
uniform float stripe_lo = -100.0; // painted safety stripe band (world y)
uniform float stripe_hi = -100.0;
varying vec3 wp;
varying vec3 lp;
varying vec3 ln;

void vertex() {
	wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	lp = VERTEX;
	ln = NORMAL;
}

float brick_h(vec2 uv, out vec2 id, out float mortar) {
	vec2 b = vec2(0.225, 0.075);
	vec2 q = uv / b;
	float row = floor(q.y);
	q.x += mod(row, 2.0) * 0.5;
	id = floor(q);
	vec2 f = fract(q);
	float m = min(min(f.x, 1.0 - f.x) * b.x, min(f.y, 1.0 - f.y) * b.y);
	mortar = 1.0 - smoothstep(0.003, 0.007, m);
	return (1.0 - mortar) * (0.8 + 0.2 * vnoise(uv * 60.0));
}

float conc_h(vec2 uv) {
	float h = vnoise(uv * 30.0) * 0.5 + fbm(uv * 4.0) * 0.5;
	vec2 tie = fract(uv / vec2(0.6, 0.6)) - 0.5;
	h -= smoothstep(0.025, 0.012, length(tie)) * 0.8;
	return h;
}

void fragment() {
	vec3 wn = normalize((INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).xyz);
	float edge = 0.0;
	if (half_size.x > 0.0) {
		vec3 nb;
		edge = bevel(lp, ln, half_size, 0.03, nb);
		wn = normalize((MODEL_MATRIX * vec4(nb, 0.0)).xyz);
	}
	vec3 an = abs(normalize((INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).xyz));
	vec2 uv;
	vec3 T;
	vec3 B;
	if (an.y > an.x && an.y > an.z) { uv = wp.xz; T = vec3(1, 0, 0); B = vec3(0, 0, 1); }
	else if (an.x > an.z) { uv = wp.zy; T = vec3(0, 0, 1); B = vec3(0, 1, 0); }
	else { uv = wp.xy; T = vec3(1, 0, 0); B = vec3(0, 1, 0); }

	float e = 0.002;
	vec3 col;
	float h0;
	float hx;
	float hy;
	if (mode == 0) {
		vec2 id;
		float mortar;
		h0 = brick_h(uv, id, mortar);
		vec2 i2; float m2;
		hx = brick_h(uv + vec2(e, 0.0), i2, m2);
		hy = brick_h(uv + vec2(0.0, e), i2, m2);
		vec3 bc = mix(col_a, col_b, hash12(id)) * (0.8 + 0.35 * fbm(uv * 9.0));
		col = mix(bc, mortar_col, mortar);
	} else {
		h0 = conc_h(uv);
		hx = conc_h(uv + vec2(e, 0.0));
		hy = conc_h(uv + vec2(0.0, e));
		col = col_a * (0.75 + 0.45 * fbm(uv * 1.5)) * (0.9 + 0.2 * vnoise(uv * 25.0));
	}
	// stains: grime toward the ground, run-off streaks hanging from above
	float streak = fbm(vec2(uv.x * 5.0, wp.y * 0.25));
	float grime = smoothstep(1.6, 0.0, wp.y) * 0.5 + smoothstep(0.55, 0.75, streak) * 0.35;
	col *= 1.0 - grime * 0.6;
	col = mix(col, col * 1.35, edge * 0.6); // chipped, lighter arrises
	if (wp.y > stripe_lo && wp.y < stripe_hi) {
		float worn = smoothstep(0.35, 0.6, fbm(uv * 6.0));
		col = mix(col, vec3(0.55, 0.42, 0.06) * 0.8, worn);
	}
	float wetv = wet * (0.6 + 0.4 * smoothstep(0.5, 0.7, streak));
	ALBEDO = col * mix(1.0, 0.6, wetv);
	ROUGHNESS = mix(0.85, 0.28, wetv);
	vec2 g = vec2(hx - h0, hy - h0) / e * 0.0025;
	vec3 nw = normalize(wn - T * g.x - B * g.y);
	NORMAL = normalize((VIEW_MATRIX * vec4(nw, 0.0)).xyz);
}
