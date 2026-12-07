// Generic painted or bare object: colour with wear, scratches, bevelled edges,
// optional wood planks (crates) or pressed ribs (dumpster).
shader_type spatial;
#include "res://shaders/noise.gdshaderinc"
#include "res://shaders/bevel.gdshaderinc"
uniform vec3 color : source_color = vec3(0.1, 0.2, 0.12);
uniform float metallic = 0.5;
uniform float rough = 0.5;
uniform float wear = 0.5;
uniform int grain_dir = -1; // -1 none, 0 x, 2 z: wood grain along that axis
uniform int crate = 0;      // 1: plank faces with a frame
uniform float ribs = 0.0;   // >0: vertical ribs this many per metre
uniform float wet = 0.5;
instance uniform vec3 half_size = vec3(0.0);
varying vec3 wp;
varying vec3 lp;
varying vec3 ln;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; lp = VERTEX; ln = NORMAL; }
void fragment() {
	vec2 uv = wp.xz + wp.yy * vec2(0.7, 1.3);
	vec3 col = color * (0.8 + 0.4 * fbm(uv * 4.0));
	vec3 n_obj = normalize(ln);
	float edge = 0.0;
	if (half_size.x > 0.0) {
		edge = bevel(lp, ln, half_size, 0.012, n_obj);
	}
	if (grain_dir >= 0) {
		float a = grain_dir == 0 ? wp.x : wp.z;
		float b = grain_dir == 0 ? wp.z + wp.y : wp.x + wp.y;
		col *= 0.75 + 0.5 * fbm(vec2(a * 1.5, b * 40.0));
	}
	float groove = 0.0;
	if (crate == 1 && half_size.x > 0.0) {
		vec3 an = abs(ln);
		vec2 f = an.y > 0.5 ? lp.xz : (an.x > 0.5 ? lp.zy : lp.xy);
		vec2 hh = an.y > 0.5 ? half_size.xz : (an.x > 0.5 ? half_size.zy : half_size.xy);
		float frame = step(hh.x - 0.07, abs(f.x)) + step(hh.y - 0.07, abs(f.y));
		float plank = fract((f.y + hh.y) / 0.13);
		groove = (1.0 - smoothstep(0.0, 0.06, min(plank, 1.0 - plank))) * (1.0 - min(frame, 1.0));
		col *= 1.0 - groove * 0.6;
		col *= mix(1.0, 1.15, min(frame, 1.0));
		col *= 0.75 + 0.5 * fbm(vec2(f.x * 1.2, floor((f.y + hh.y) / 0.13) * 7.0 + f.y * 30.0));
	}
	if (ribs > 0.0) {
		float r = sin(lp.x * 6.2831 * ribs);
		n_obj = normalize(n_obj + vec3(cos(lp.x * 6.2831 * ribs) * 0.5, 0, 0) * step(abs(ln.y), 0.5) * smoothstep(0.85, 0.95, abs(r) + 0.2));
	}
	float worn = clamp(smoothstep(0.6, 0.7, fbm(uv * 12.0)) * wear + edge * wear * 0.8, 0.0, 1.0);
	col = mix(col, vec3(0.16), worn);
	ALBEDO = col * mix(1.0, 0.7, wet);
	METALLIC = mix(metallic, 0.9, worn * step(0.1, metallic));
	ROUGHNESS = clamp(rough + (fbm(uv * 20.0) - 0.5) * 0.3, 0.05, 1.0) * mix(1.0, 0.6, wet);
	vec3 nw = normalize((MODEL_MATRIX * vec4(n_obj, 0.0)).xyz);
	NORMAL = normalize((VIEW_MATRIX * vec4(nw, 0.0)).xyz);
}
