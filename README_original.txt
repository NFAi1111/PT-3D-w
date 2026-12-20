PHYSIO 3D WEB KIT
=================

Files:
- index.html : เว็บตัวอย่าง Three.js มี 6 ฉาก เปลี่ยนฉากได้ ตัวละครชาย/หญิงขยับตัว โบกมือ/ทักทายได้
- physio_mascots.glb : โมเดล 3D chibi ชายและหญิงแบบ low-poly แยกชิ้นส่วนสี สามารถนำเข้า Blender/Three.js ได้

วิธีเปิด:
1) แตก ZIP
2) เปิดโฟลเดอร์ด้วย VS Code
3) ใช้ส่วนขยาย Live Server แล้วกด Open with Live Server
   (หรืออัปโหลด index.html ไปยังเว็บโฮสติ้งที่รองรับ HTTPS)
4) ต้องเชื่อมต่ออินเทอร์เน็ตเพื่อโหลด Three.js จาก CDN

หมายเหตุ:
- GLB เป็นโมเดลประกอบจากชิ้นส่วนพื้นฐาน เหมาะเป็นต้นแบบและแก้ไขต่อใน Blender
- แอนิเมชันในหน้าเว็บเป็น procedural animation ด้วย Three.js ไม่ใช่ skeletal animation ที่ฝังอยู่ใน GLB
- ฉากต่าง ๆ สร้างด้วย geometry ในเว็บ ไม่ใช่ภาพฉากสำเร็จรูป
