struct Uniforms {
    viewProjection : mat4x4<f32>,
    model : mat4x4<f32>,
    color : vec4<f32>,
};

@group(0) @binding(0) var<uniform> uniforms : Uniforms;
@group(0) @binding(1) var mySampler : sampler;
@group(0) @binding(2) var myTexture : texture_2d<f32>;

fn shade(baseColor:vec3<f32>,vNormal:vec3<f32>)->vec4<f32>{
        let lightDir = normalize(vec3<f32>(1.0, 2.0, 1.0));
    let viewDir = vec3<f32>(0.0, 0.0, 1.0);
    let normal = normalize(vNormal);

    let ambient = 0.2 * baseColor;
    let diffuse = max(dot(normal, lightDir), 0.0) * baseColor;
    let halfVec = normalize(lightDir + viewDir);
    let specular = 0.5 * pow(max(dot(normal, halfVec), 0.0), 32.0) * vec3<f32>(1.0, 1.0, 1.0);

    return vec4<f32>(ambient + diffuse + specular, 1.0);
}
@fragment
fn main(
    @location(0) vNormal : vec3<f32>,
    @location(1) vColor : vec3<f32>,
    @location(2) vWorldPos : vec3<f32>,
    @location(3) vUV:vec2<f32>
) -> @location(0) vec4<f32> {
    return shade(vColor,vNormal);
    //texture
    //let textureColor=textureSample(myTexture,mySampler,vUV);
    //let baseColor=mix(vColor,textureColor.rgb,textureColor.a);

    // Lighting setup
    // TODO: Define lighting direction, view position, etc.
    // e.g. let lightDir = ...
    //let lightDir=normalize(vec3(1.0,2.0,1.0));
    //let viewDir=vec3<f32>(0.0,0.0,1.0);
    //let normal=normalize(vNormal);

    // TODO: Calculate Ambient component
    //let Ambient=0.2*baseColor;
    // TODO: Calculate Diffuse component (Lambert or similar)
    //let Diffuse=max(dot(normal,lightDir),0.0)*baseColor;
    // TODO: Calculate Specular component (Blinn-Phong)
    //let highlight=normalize(lightDir+viewDir);
    //let Specular=0.5*pow(max(dot(normal,highlight),0.0),32.0)*vec3<f32>(1.0,1.0,1.0);
    // TODO: Combine components and return final color
    //let result=Ambient+Diffuse+Specular;
    //return vec4<f32>(result,1.0);
    // Placeholder output (just the raw color)
    //return vec4<f32>(vColor, 1.0);
}

@fragment
fn overlay(
    @location(0) vNormal : vec3<f32>,
    @location(1) vColor : vec3<f32>,
    @location(2) vWorldPos : vec3<f32>,
    @location(3) vUV : vec2<f32>
) -> @location(0) vec4<f32> {
    let tex = textureSample(myTexture, mySampler, vUV);
    if (vUV.x < 0.0 || vUV.y < 0.0 || tex.a < 0.004) {
        discard;
    }
    let baseColor = mix(vColor, tex.rgb, tex.a);
    return shade(baseColor, vNormal);
}