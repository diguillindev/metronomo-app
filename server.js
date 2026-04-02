const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: "*" },
    connectionStateRecovery: {}
});

// Servir archivos estáticos (tu HTML)
app.use(express.static(path.join(__dirname, 'public')));



// Almacenamiento en memoria de salas
const rooms = new Map(); // roomId -> { tempo, isPlaying, startTime, participants: Set(socketId), hostId }

io.on('connection', (socket) => {
    console.log(`🟢 Cliente conectado: ${socket.id}`);

    // Crear sala
    socket.on('create-room', () => {
        let roomId;
        do {
            roomId = Math.random().toString(36).substring(2, 8).toUpperCase();
        } while (rooms.has(roomId));
        
        rooms.set(roomId, {
            tempo: 120,
            isPlaying: false,
            startTime: null,
            participants: new Set([socket.id]),
            hostId: socket.id
        });
        
        socket.join(roomId);
        socket.emit('room-created', { roomId });
        socket.emit('joined-room', { roomId, isHost: true, tempo: 120, playing: false });
        updateRoomCount(roomId);
        console.log(`📁 Sala creada: ${roomId} por ${socket.id}`);
    });
    
    // Unirse a sala
    socket.on('join-room', ({ roomId }) => {
        const room = rooms.get(roomId);
        if (!room) {
            socket.emit('error-message', { msg: 'La sala no existe' });
            return;
        }
        
        const isHost = (room.hostId === socket.id);
        socket.join(roomId);
        room.participants.add(socket.id);
        
        socket.emit('joined-room', { roomId, isHost, tempo: room.tempo, playing: room.isPlaying });
        
        // Si el metrónomo ya está sonando, enviar estado actual con startTime para sincronizar
        if (room.isPlaying && room.startTime) {
            socket.emit('current-state', { tempo: room.tempo, playing: true, startTime: room.startTime });
        } else {
            socket.emit('current-state', { tempo: room.tempo, playing: false, startTime: null });
        }
        
        updateRoomCount(roomId);
        console.log(`➕ ${socket.id} se unió a ${roomId}`);
    });
    
    // Rejoin después de reconexión
    socket.on('rejoin-room', ({ roomId }) => {
        const room = rooms.get(roomId);
        if (room && room.participants.has(socket.id)) {
            socket.join(roomId);
            const isHost = (room.hostId === socket.id);
            socket.emit('joined-room', { roomId, isHost, tempo: room.tempo, playing: room.isPlaying });
            if (room.isPlaying && room.startTime) {
                socket.emit('current-state', { tempo: room.tempo, playing: true, startTime: room.startTime });
            }
            updateRoomCount(roomId);
        }
    });
    
    // Solicitar estado actual (útil para nuevos oyentes)
    socket.on('request-current-state', ({ roomId }) => {
        const room = rooms.get(roomId);
        if (room && room.participants.has(socket.id)) {
            socket.emit('current-state', { tempo: room.tempo, playing: room.isPlaying, startTime: room.startTime });
        }
    });
    
    // Comandos del host
    socket.on('start-metronome', ({ roomId, startTime, tempo }) => {
        const room = rooms.get(roomId);
        if (room && room.hostId === socket.id) {
            room.isPlaying = true;
            room.startTime = startTime;
            room.tempo = tempo;
            // Broadcast a todos en la sala (incluido el host)
            io.to(roomId).emit('start-metronome', { startTime, tempo });
        }
    });
    
    socket.on('stop-metronome', ({ roomId }) => {
        const room = rooms.get(roomId);
        if (room && room.hostId === socket.id) {
            room.isPlaying = false;
            room.startTime = null;
            io.to(roomId).emit('stop-metronome');
        }
    });
    
    socket.on('change-tempo', ({ roomId, tempo }) => {
        const room = rooms.get(roomId);
        if (room && room.hostId === socket.id) {
            room.tempo = tempo;
            io.to(roomId).emit('tempo-changed', { tempo });
        }
    });
    
    // Desconexión
    socket.on('disconnect', () => {
        console.log(`🔴 Cliente desconectado: ${socket.id}`);
        for (let [roomId, room] of rooms.entries()) {
            if (room.participants.has(socket.id)) {
                room.participants.delete(socket.id);
                if (room.hostId === socket.id) {
                    // Si el host se va, cerrar sala o elegir nuevo host? para MVP cerramos sala.
                    io.to(roomId).emit('error-message', { msg: 'El anfitrión cerró la sala' });
                    rooms.delete(roomId);
                    console.log(`🗑 Sala ${roomId} eliminada (host desconectado)`);
                } else {
                    updateRoomCount(roomId);
                }
                break;
            }
        }
    });
    
    function updateRoomCount(roomId) {
        const room = rooms.get(roomId);
        if (room) {
            const count = room.participants.size;
            io.to(roomId).emit('room-update', { participantCount: count });
        }
    }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`);
});