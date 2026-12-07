// Rocketbox cut-out surface (lashes, hair cards). Kept separate from the skin
// shader: SSS plus alpha scissor in one shader hangs pipeline compilation on
// lavapipe.
// Rocketbox avatar surface: colour + normal + specular mask, with a wetness term
// for rain. Specular in Rocketbox is a 3ds Max gloss mask, so it drives roughness.
shader_type spatial;
render_mode depth_draw_opaque, cull_disabled;

uniform sampler2D albedo_tex : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D normal_tex : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D spec_tex : hint_default_black, filter_linear_mipmap_anisotropic, repeat_enable;
uniform float rough_dry = 0.82;
uniform float rough_gloss = 0.32;
uniform float wet : hint_range(0.0, 1.0) = 0.0;
uniform float normal_y_flip = 1.0;

void fragment() {
	vec4 a = texture(albedo_tex, UV);
	// water darkens porous cloth and skin and makes everything glossier
	ALBEDO = a.rgb * mix(1.0, 0.72, wet);
	float s = texture(spec_tex, UV).r;
	ROUGHNESS = mix(rough_dry, rough_gloss, s) * mix(1.0, 0.55, wet);
	SPECULAR = 0.5;
	vec3 n = texture(normal_tex, UV).rgb;
	n.g = mix(n.g, 1.0 - n.g, step(normal_y_flip, 0.0));
	NORMAL_MAP = n;
	NORMAL_MAP_DEPTH = 1.0;
	ALPHA = a.a;
	ALPHA_SCISSOR_THRESHOLD = 0.45;
}
