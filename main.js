import { setCanvasSize, loadShaders, parseOBJ, mat4, hexToRgb01, UVMapping } from "./utils.js";

const canvas = document.getElementById("gpu-canvas");

let device, context, pipeline;
let linePipeline=null;
let BindGroupLayout;
let emptyTexture;
let projectionMatrix, viewMatrix;
let depthTexture; 
let vectorVertexBuffer=null;


// Scene data
let renderableObjects = [];
let sceneBounds = null;

//sphere buffer variables
let sphereVertexBuffer=null;
let sphereIndexBuffer=null;
let sphereIndexCount=0;
let sphereUniformBuffer=null;
let sphereBindGroup=null;
let sphereUVBuffer=null;
//ground buffer variables
let groundVertexBuffer=null;
let groundUVBuffer=null;
let groundUniformBuffer=null;
let groundBindGroup=null;
let groundVertexCount=0;
//dot per second variables
let trail=[];
let trailTimer=0;
const trailInterval=0.15;
const maxTrail=40;
let markerUniformBuffers=[];
let markerBindGroups=[];

let sampler=null;
let lastFrameTime=null;

//physics related data
let ballPosition=[0,10,0];
let ballVel=[0,0,0];
let gravity=-9.81;
let restitution=0.7;
const ballRadius=1.0;
const groundY=0;

//bind group uniform buffer
let accelUniformBuffer=null;
let velUniformBuffer=null;
let accelBindGroup=null;
let velBindGroup=null;

//orbit camera
let cameraYaw=0.4;
let cameraPitch=0.3;
let cameraDistance=25;
let isDragging=false;
let lastMouseX=0;
let lastMouseY=0;

//projcectile motion
let launchSpeed=8;
let launchAngle=45*Math.PI/180;

const shaderPaths = {
    vertex: "./vertex.wgsl",
    fragment: "./fragment.wgsl",
};

function createSphere(radius=1,latSegments=16,lonSegments=16){
    const positions=[];
    const normals=[];
    const indices=[];
    //vertex
    for(let y=0;y<=latSegments;y++){
        const v=y/latSegments;
        const phi=v*Math.PI;

        for(let x=0;x<=lonSegments;x++){
            const u=x/lonSegments;
            const theta=2*u*Math.PI;

                
            const px=radius*Math.sin(phi)*Math.cos(theta);
            const py=radius*Math.cos(phi);
            const pz=radius*Math.sin(phi)*Math.sin(theta);

            positions.push(px,py,pz);

            const len=Math.hypot(px,py,pz)||1;
            normals.push(px/len,py/len,pz/len);
        }
    }


    for (let y=0;y<latSegments;y++){
        for (let x=0;x<lonSegments;x++){
            const a=y*(lonSegments+1)+x;
            const b=a+lonSegments+1;

            indices.push(a,b,a+1);
            indices.push(b,b+1,a+1);
        }
    }

    return{
        positions:new Float32Array(positions),
        normals:new Float32Array(normals),
        indices:new Uint16Array(indices)
    };



}

//create ground
function createGround(size=10){
    const positions=new Float32Array([
        -size,0,-size,
        size,0,-size,
        size,0,size,
        -size,0,-size,
        size,0,size,
        -size,0,size,
    ]);

    const normals=new Float32Array([
        0,1,0,
        0,1,0,
        0,1,0,
        0,1,0,
        0,1,0,
        0,1,0,
    ]);
    return {positions,normals,vertexCount:6};
}
async function init() {
    if (!navigator.gpu) {
        throw new Error("WebGPU not supported on this browser.");
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
        throw new Error("No appropriate GPUAdapter found.");
    }
    device = await adapter.requestDevice();

    context = canvas.getContext("webgpu");
    const canvasFormat = navigator.gpu.getPreferredCanvasFormat();
    context.configure({
        device: device,
        format: canvasFormat,
        alphaMode: "premultiplied",
    });
    setCanvasSize(canvas);

    const { vertex, fragment } = await loadShaders(shaderPaths);
    BindGroupLayout=device.createBindGroupLayout({
        entries:[
            {binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{type:"uniform"}},
            {binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{}},
            {binding:2,visibility:GPUShaderStage.FRAGMENT,texture:{}},
        ],
    });
    const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[BindGroupLayout]});
    
    // Create pipeline
    const vertexModule=device.createShaderModule({code:vertex});
    const fragmentModule=device.createShaderModule({code:fragment});
    const makeMeshPipeline=(fragEntry,depthCompare)=>device.createRenderPipeline({
        layout: pipelineLayout,
        vertex: {
            module: vertexModule,
            entryPoint: "main",
            buffers: [
                {
                    arrayStride: 24, 
                    attributes: [
                        { shaderLocation: 0, offset: 0, format: "float32x3" }, // Position
                        { shaderLocation: 1, offset: 12, format: "float32x3" }, // Normal
                    ],
                },
                {
                    //uv
                    arrayStride:8,
                    attributes:[{shaderLocation:2,offset:0,format:"float32x2"}],
                },
            ],
        },
        fragment: {
            module: fragmentModule,
            entryPoint: fragEntry,
            targets: [{ format: canvasFormat }],
        },
        primitive: {
            topology: "triangle-list",
            cullMode: "none",
        },
        depthStencil: {
            depthWriteEnabled: true,
            depthCompare,
            format: "depth24plus",
            depthBias:1,depthBiasSlopeScale:1,
        }
    });
    
    pipeline = makeMeshPipeline("main","less");
//    overlayPipeline=makeMeshPipeline("overlay","less-equal");
        

    // Create linePipeline

    const lineVertexCode=await(await fetch("./line-vertex.wgsl")).text();
    const lineFragmentCode=await(await fetch("./line-fragment.wgsl")).text();

    linePipeline = device.createRenderPipeline({
        layout: pipelineLayout,
        vertex: {
            module: device.createShaderModule({ code: lineVertexCode }),
            entryPoint: "main",
            buffers: [
                {
                    arrayStride: 12, 
                    attributes: [
                        { shaderLocation: 0, offset: 0, format: "float32x3" } // Position
                    ],
                },
            ],
        },
        fragment: {
            module: device.createShaderModule({ code: lineFragmentCode }),
            entryPoint: "main",
            targets: [{ format: canvasFormat }],
        },
        primitive: {
            topology: "line-list",
            cullMode: "none",
        },
        depthStencil: {
            depthWriteEnabled: true,
            depthCompare: "less",
            format: "depth24plus",
        }
    });
    
    sampler=device.createSampler({
        magFilter:"linear",
        minFilter:"linear",
        addressModeU:"clamp-to-edge",
        addressModeV:"clamp-to-edge",
    });
    
    emptyTexture=device.createTexture({
        size:[1,1],
        format:"rgba8unorm",
        usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST,
    })
    device.queue.writeTexture({texture:emptyTexture},new Uint8Array([0,0,0,0]), {bytesPerRow:4},{width:1,height:1});

    //uniform+bind group of acceleration and velocity
    accelUniformBuffer=device.createBuffer({
        size:144,
        usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,
    });
    accelBindGroup=device.createBindGroup({
        layout:BindGroupLayout,
        entries:[
            {binding:0,resource:{buffer:accelUniformBuffer}},
            {binding:1,resource:sampler},
            {binding:2,resource:emptyTexture.createView()},
        ],
    });

    velUniformBuffer=device.createBuffer({
        size:144,
        usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,
    });
    velBindGroup=device.createBindGroup({
        layout:BindGroupLayout,
        entries:[
            {binding:0,resource:{buffer:velUniformBuffer}},
            {binding:1,resource:sampler},
            {binding:2,resource:emptyTexture.createView()},
        ],
    });

    //vertor buffer
    const maxVectorVerts=4;
    vectorVertexBuffer=device.createBuffer({
        size:maxVectorVerts*3*4,
        usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST,
    });
    //sphere data
    const sphereData=createSphere(1.0,20,20);
    const vertexCount=sphereData.positions.length/3;
    const interleaved=new Float32Array(vertexCount*6);

    for (let i=0;i<vertexCount;i++){
        interleaved.set(sphereData.positions.subarray(i*3,i*3+3),i*6);
        interleaved.set(sphereData.normals.subarray(i*3,i*3+3),i*6+3);
    }

    sphereVertexBuffer=device.createBuffer({
        size: interleaved.byteLength,
        usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(sphereVertexBuffer,0,interleaved);

    const dummyUV = new Float32Array(vertexCount * 2).fill(0);
    sphereUVBuffer = device.createBuffer({
        size: dummyUV.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(sphereUVBuffer, 0, dummyUV);

    sphereIndexBuffer=device.createBuffer({
        size:sphereData.indices.byteLength,
        usage: GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(sphereIndexBuffer,0,sphereData.indices);
    sphereIndexCount=sphereData.indices.length;

    sphereUniformBuffer=device.createBuffer({
        size:144,
        usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,
    });

    const aspect = canvas.width / canvas.height;
    projectionMatrix = mat4.perspective(Math.PI / 4, aspect, 1.0, 5000.0);
    viewMatrix=mat4.lookAt([0,6,40],[0,0,0],[0,1,0]);

    const model=mat4.identity();
    const viewProjection=mat4.multiply(projectionMatrix,viewMatrix);

    //const accelScratch=new Float32Array(36);
    //accelScratch.set(accelScratch,0);
    //accelScratch.set(model,16);
    //accelScratch.set([1.0,0.2,0.2,1.0],32);
    //device.queue.writeBuffer(accelUniformBuffer,0,accelScratch);

    //const velScratch=new Float32Array(36);
    //accelScratch.set(velScratch,0);
    //accelScratch.set(model,16);
    //accelScratch.set([0.2,1.2,0.3,1.0],32);
    //device.queue.writeBuffer(velUniformBuffer,0,velScratch);

    device.queue.writeBuffer(sphereUniformBuffer,0,viewProjection);
    device.queue.writeBuffer(sphereUniformBuffer,64,model);
    device.queue.writeBuffer(sphereUniformBuffer,128,new Float32Array([0.2,0.6,1.0,1.0]));

    sphereBindGroup=device.createBindGroup({
        layout:BindGroupLayout,
        entries:[
            {binding:0,resource:{buffer:sphereUniformBuffer}},
            {binding:1,resource:sampler},
            {binding:2,resource:emptyTexture.createView()},
        ],
    });

    //marker dot
    const MAX_MARKERS=40;
    for(let i=0;i<MAX_MARKERS;i++){
        const ub=device.createBuffer({
            size:144,
            usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,
        });
        const bg=device.createBindGroup({
            layout:BindGroupLayout,
            entries:[
            {binding:0,resource:{buffer:ub}},
            {binding:1,resource:sampler},
            {binding:2,resource:emptyTexture.createView()},
            ],
        });
        markerUniformBuffers.push(ub);
        markerBindGroups.push(bg);
    }
    //ground
    const groundData=createGround(50);
    groundVertexCount=groundData.vertexCount;

    const groundInterleaved=new Float32Array(groundVertexCount*6);
    for (let i=0;i<groundVertexCount;i++){
        groundInterleaved.set(groundData.positions.subarray(i*3,i*3+3),i*6);
        groundInterleaved.set(groundData.normals.subarray(i*3,i*3+3),i*6+3);
    }

    groundVertexBuffer=device.createBuffer({
        size:groundInterleaved.byteLength,
        usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(groundVertexBuffer,0,groundInterleaved);

    const groundDummyUV=new Float32Array(groundVertexCount*2).fill(0);
    groundUVBuffer=device.createBuffer({
        size:groundDummyUV.byteLength,
        usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(groundUVBuffer,0,groundDummyUV);

    groundUniformBuffer=device.createBuffer({
        size:144,
        usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,
    });

    const groundModel=mat4.identity();
    const groundViewProjection=mat4.multiply(projectionMatrix,viewMatrix);
    device.queue.writeBuffer(groundUniformBuffer,0,groundViewProjection);
    device.queue.writeBuffer(groundUniformBuffer,64,groundModel);
    device.queue.writeBuffer(groundUniformBuffer,128,new Float32Array([0.35,0.35,0.35,1.0]));

    groundBindGroup=device.createBindGroup({
        layout:BindGroupLayout,
        entries:[
            {binding:0,resource:{buffer:groundUniformBuffer}},
            {binding:1,resource:sampler},
            {binding:2,resource:emptyTexture.createView()},
        ],
    });
    // TODO: Add event listeners for UI buttons
    // 1. Get button elements by ID
    const selectedView = document.querySelectorAll('input[name="view"]');
    // 2. Add 'click' event listeners to call setCameraView with appropriate arguments ('front', 'top', 'iso')
    selectedView.forEach(radio => {
        radio.addEventListener('change',(event)=>{
            console.log("Choose view: ",event.target.value);
            if(event.target.value=='FrontView'){
                setCameraView('front');
            }
            if(event.target.value=='TopDown'){
                setCameraView('top');
            }
            if(event.target.value=='Isometric'){
                setCameraView('iso');
            }
        })
    });

    // viewMatrix is read while building per-object uniforms.
    viewMatrix = mat4.lookAt([0, 6, 40], [0, 0, 0], [0, 1, 0]);

    canvas.addEventListener("mousedown",(e)=>{
    isDragging=true;
    lastMouseX=e.clientX;
    lastMouseY=e.clientY;
    });
    window.addEventListener("mouseup",()=>isDragging=false);
    window.addEventListener("mousemove",(e) => {
        if (!isDragging) return;
        const dx=e.clientX-lastMouseX;
        const dy=e.clientY-lastMouseY;
        cameraYaw-= dx*0.005;
        cameraPitch=Math.max(-1.2,Math.min(1.2,cameraPitch-dy*0.005));
        lastMouseX=e.clientX;
        lastMouseY=e.clientY;
    });
    
    canvas.addEventListener("wheel",(e)=>{
        cameraDistance=Math.max(5,Math.min(80,cameraDistance+e.deltaY*0.02));
        e.preventDefault();
    });
    requestAnimationFrame(render);
}



function ensureDepthTexture() {
    const width = canvas.width;
    const height = canvas.height;
    if (depthTexture && depthTexture.width === width && depthTexture.height === height) return;

    depthTexture?.destroy();
    depthTexture = device.createTexture({
        size: [width, height],
        format: "depth24plus",
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
}

function render(now) {
    requestAnimationFrame(render);

    if (!device || !pipeline || !projectionMatrix || !viewMatrix ) return;

    const dt = lastFrameTime === null ? 0 : Math.min((now - lastFrameTime) / 1000, 0.1);
    lastFrameTime = now;

    const eyeX=cameraDistance*Math.cos(cameraPitch)*Math.sin(cameraYaw);
    const eyeY=cameraDistance*Math.sin(cameraPitch);
    const eyeZ=cameraDistance*Math.cos(cameraPitch)*Math.cos(cameraYaw);
    viewMatrix=mat4.lookAt([eyeX,eyeY,eyeZ],[0,2,0],[0,1,0]);
    //physics update
    ballVel[1]+=gravity*dt;
    ballPosition[0]+=ballVel[0]*dt;
    ballPosition[1]+=ballVel[1]*dt;
    ballPosition[2]+=ballVel[2]*dt;

    //restitution
    if(ballPosition[1]-ballRadius<groundY){
        ballPosition[1]=groundY+ballRadius;
        ballVel[1]*=-restitution;
    }

    //dot per seconds
    trailTimer+=dt;
    if (trailTimer>=trailInterval){
        trailTimer=0;
        trail.push([...ballPosition]);
        if (trail.length>maxTrail)
            trail.shift();
    }
    
    const viewProjection = mat4.multiply(projectionMatrix, viewMatrix);

    //render ground
    const groundModel=mat4.identity();
    const scratchGround=new Float32Array(32);
    scratchGround.set(viewProjection,0);
    scratchGround.set(groundModel,16);
    device.queue.writeBuffer(groundUniformBuffer,0,scratchGround);

    // Update ViewProjection Matrix for all objects
    const model=mat4.translation(ballPosition[0],ballPosition[1],ballPosition[2]);
    const scratch = new Float32Array(32);
    scratch.set(viewProjection,0);
    scratch.set(model,16);
    device.queue.writeBuffer(sphereUniformBuffer,0,scratch);      
    for (const obj of renderableObjects) {
        let model = obj.baseModel;
        scratch.set(viewProjection, 0);
        scratch.set(model, 16);
        device.queue.writeBuffer(obj.uniformBuffer, 0, scratch);
    }

    const accelScale=0.6;
    const velScale=0.6;
    const acceloffset=1.5;
    const veloffset=-1.5;
    const accelStart=[
        ballPosition[0]+acceloffset,
        ballPosition[1],
        ballPosition[2]
    ];

    const velStart=[
        ballPosition[0]+veloffset,
        ballPosition[1],
        ballPosition[2]
    ];
    
    const accelEnd=[
        accelStart[0],
        accelStart[1]+gravity*accelScale,
        accelStart[2]
    ];

    const velEnd=[
        velStart[0]+ballVel[0]*velScale,
        velStart[1]+ballVel[1]*velScale,
        velStart[2]+ballVel[2]*velScale
    ];

    const vectorData=new Float32Array([
        ...accelStart,
        ...accelEnd,

        ...velStart,
        ...velEnd,
    ]);
    device.queue.writeBuffer(vectorVertexBuffer,0,vectorData);



    const ident=mat4.identity();

    const accelScratch=new Float32Array(36);
    accelScratch.set(viewProjection,0);
    accelScratch.set(ident,16);
    accelScratch.set([1.0,0.2,0.2,1.0],32);
    device.queue.writeBuffer(accelUniformBuffer,0,accelScratch);

    const velScratch=new Float32Array(36);
    velScratch.set(viewProjection,0);
    velScratch.set(ident,16);
    velScratch.set([0.2,1.2,0.3,1.0],32);
    device.queue.writeBuffer(velUniformBuffer,0,velScratch);


    

    const commandEncoder = device.createCommandEncoder();
    const textureView = context.getCurrentTexture().createView();

    ensureDepthTexture();
    
    const renderPassDescriptor = {
        colorAttachments: [{
            view: textureView,
            clearValue: { r: 0.1, g: 0.1, b: 0.1, a: 1.0 }, // Background color
            loadOp: 'clear',
            storeOp: 'store',
        }],
        depthStencilAttachment: {
            view: depthTexture.createView(),
            depthClearValue: 1.0,
            depthLoadOp: 'clear',
            depthStoreOp: 'store',
        },
    };

    const passEncoder = commandEncoder.beginRenderPass(renderPassDescriptor);
    passEncoder.setPipeline(pipeline);

    //draw ground
    passEncoder.setBindGroup(0,groundBindGroup);
    passEncoder.setVertexBuffer(0,groundVertexBuffer);
    passEncoder.setVertexBuffer(1,groundUVBuffer);
    passEncoder.draw(6);
    //dot per seconds
    const markerScale=0.25;
    const sideOffset=3.0;
    for (let i=0;i<trail.length;i++){
        const p=trail[i];
        const t=i/Math.max(trail.length-1,1);
        const markerPos=[p[0]+sideOffset,p[1],p[2]];
        const markerModel=mat4.multiply(mat4.translation(markerPos[0],markerPos[1],markerPos[2]), mat4.scale(markerScale,markerScale,markerScale));
    
        const markerScratch=new Float32Array(36);
        markerScratch.set(viewProjection,0);
        markerScratch.set(markerModel,16);
        const change=0.4+0.6*t;        
        markerScratch.set([1.0,change*0.6,0.2,1.0],32);
     
        //dimmer for older dot
  
        device.queue.writeBuffer(markerUniformBuffers[i],0,markerScratch);

        passEncoder.setBindGroup(0,markerBindGroups[i]);
        passEncoder.setVertexBuffer(0,sphereVertexBuffer);
        passEncoder.setVertexBuffer(1,sphereUVBuffer);
        passEncoder.setIndexBuffer(sphereIndexBuffer,"uint16");
        passEncoder.drawIndexed(sphereIndexCount);
    }
    //draw sphere
    const mainmodel=mat4.translation(ballPosition[0],ballPosition[1],ballPosition[2]);
    const mainscratch = new Float32Array(32);
    mainscratch.set(viewProjection,0);
    mainscratch.set(mainmodel,16);
    device.queue.writeBuffer(sphereUniformBuffer,0,mainscratch); 
    device.queue.writeBuffer(sphereUniformBuffer,128,new Float32Array([0.2,0.6,1.0,1.0])); 
    passEncoder.setBindGroup(0,sphereBindGroup);
    passEncoder.setVertexBuffer(0,sphereVertexBuffer);
    passEncoder.setVertexBuffer(1,sphereUVBuffer);
    passEncoder.setIndexBuffer(sphereIndexBuffer,"uint16");
    passEncoder.drawIndexed(sphereIndexCount);

    //set pipeline
    passEncoder.setPipeline(linePipeline);
    //draw acceleration line and velocity line
    passEncoder.setBindGroup(0,accelBindGroup);
    passEncoder.setVertexBuffer(0,vectorVertexBuffer);
    passEncoder.draw(2,1,0,0);

    passEncoder.setBindGroup(0,velBindGroup);
    passEncoder.setVertexBuffer(0,vectorVertexBuffer);
    passEncoder.draw(2,1,2,0);
    // Draw objects
    //for (const obj of renderableObjects) {
    //    passEncoder.setVertexBuffer(0, obj.mesh.buffer);
    //    passEncoder.setVertexBuffer(1,obj.mesh.uvBuffers.none);
    //    passEncoder.setBindGroup(0, obj.baseBindGroup);
    //    passEncoder.draw(obj.mesh.count);
    //}


    passEncoder.end();
    device.queue.submit([commandEncoder.finish()]);
}

window.addEventListener("resize", () => {
    setCanvasSize(canvas);
    
    const aspect = canvas.width / canvas.height;
    projectionMatrix = mat4.perspective(Math.PI / 4, aspect, 1.0, 5000.0);
    viewMatrix=mat4.lookAt([0,6,40],[0,0,0],[0,1,0]);
});

function setCameraView(type) {
    currentView=type;
    console.log(`Switching camera to: ${type}`);
    let cx, cy, cz, dx, dy, dz;
    if (sceneBounds) {
        cx = (sceneBounds.minX + sceneBounds.maxX) / 2;
        cy = (sceneBounds.minY + sceneBounds.maxY) / 2;
        cz = (sceneBounds.minZ + sceneBounds.maxZ) / 2;
        dx = sceneBounds.maxX - sceneBounds.minX;
        dy = sceneBounds.maxY - sceneBounds.minY;
        dz = sceneBounds.maxZ - sceneBounds.minZ;
    } else {
        cx = 24; cy = 48; cz = 0; dx = 400; dy = 100; dz = 400;
    }
    const margin = Math.max(dx, dy, dz) * 2.0; //change the weighting to 2.0 instead of 1.5
    let eye, up;
    
    // For iso view, we want to look at the center of the scene from a diagonal angle.
    // The current implementation uses positive offsets for eye position.
    
    switch (type) {
        case 'front':
            // TODO: Calculate eye position and up vector for Front view
            eye = [cx,cy,cz+margin];
            up = [0, 1, 0];
            break;
        case 'top':
            // TODO: Calculate eye position and up vector for Top view
            eye = [cx,cy+margin,cz];
            up = [0, 0, -1];
            break;
        case 'iso':
        default:
            // TODO: Calculate eye position and up vector for Isometric view
            eye = [cx+margin,cy+margin,cz+margin];
            up = [0, 1, 0];
            break;
    }

    viewMatrix = mat4.lookAt(eye, [cx, cy, cz], up);
    console.log("New view matrix:", viewMatrix);
}

document.getElementById("gravitySlider").addEventListener("input", (e)=>{
    gravity=parseFloat(e.target.value);
    document.getElementById("gravityLabel").textContent=gravity.toFixed(1);
});
document.getElementById("restitutionSlider").addEventListener("input", (e)=>{
    restitution=parseFloat(e.target.value);
    document.getElementById("restitutionLabel").textContent=restitution.toFixed(2);
});
document.getElementById("resetButton").addEventListener("click",()=>{
    ballPosition=[0,15,0];
    ballVel=[0,0,0];
    trail=[];
});
document.getElementById("speedSlider").addEventListener("input",(e)=>{
  launchSpeed=parseFloat(e.target.value);
  document.getElementById("speedLabel").textContent = launchSpeed;
});
document.getElementById("angleSlider").addEventListener("input",(e)=>{
  const deg=parseFloat(e.target.value);
  launchAngle=deg*Math.PI / 180;
  document.getElementById("angleLabel").textContent=deg+"°";
});
document.getElementById("launchBtn").addEventListener("click",()=>{
  ballPosition=[-8,9,0];
  ballVel=[
    launchSpeed*Math.cos(launchAngle),
    launchSpeed*Math.sin(launchAngle),
    0
  ];
  trail=[];
});

init().catch(console.error);
