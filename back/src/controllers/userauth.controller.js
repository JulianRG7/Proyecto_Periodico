import User from '../models/userauth.model.js';
import jwt from 'jsonwebtoken';
import redisClient from '../config/redis.config.js'; // Cliente de Redis

// Función auxiliar para generar JWT
const generateToken = (userId, role) => {
  return jwt.sign({ id: userId, role }, process.env.JWT_SECRET || 'mi_secreto_seguro', {
    expiresIn: '72h'
  });
};

// [POST] /api/auth/register
export const registerUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    // 1. Verificar si el usuario ya existe
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: 'El usuario con este email ya existe.' });
    }

    // 2. Crear un nuevo usuario (el hash se realiza en el pre-save hook del modelo)
    const newUser = new User({ email, password });
    await newUser.save();

    // 3. Generar token
    const token = generateToken(newUser._id, newUser.role);

    // 4. Respuesta
    res.status(201).json({ 
      message: 'Registro exitoso', 
      token, 
      user: { id: newUser._id, email: newUser.email, role: newUser.role }
    });
  } catch (error) {
    res.status(500).json({ message: 'Error en el servidor durante el registro', error: error.message });
  }
};

// [POST] /api/auth/login
export const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    // 1. Buscar el usuario
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({ message: 'Credenciales inválidas.' });
    }

    // 2. Comparar la contraseña (usando el método del modelo)
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ message: 'Credenciales inválidas.' });
    }

    // 3. Generar token
    const token = generateToken(user._id, user.role);
    
    // OPCIONAL: Caché de perfil en Redis para acceso rápido
    // Almacena datos del usuario (sin contraseña) en Redis por el mismo tiempo que dura el token
    const profileKey = `user:${user._id}`;
    await redisClient.set(profileKey, JSON.stringify({ id: user._id, email: user.email, role: user.role }), {
        EX: 3600 // Expira en 1 hora (60 segundos * 60 minutos)
    });
    console.log(`Perfil de usuario ${user._id} cacheado en Redis.`);


    // 4. Respuesta
    res.status(200).json({ 
      message: 'Inicio de sesión exitoso', 
      token, 
      user: { 
        id: user._id,  // ← IMPORTANTE: Esto debe estar
        email: user.email, 
        role: user.role 
      }
    });
  } catch (error) {
    res.status(500).json({ message: 'Error en el servidor durante el login', error: error.message });
  }
};

// [POST] /api/auth/logout
export const logoutUser = async (req, res) => {
    try {
        const token = req.headers.authorization?.split(' ')[1];
        if (token) {
            // Decodificar el token para obtener su tiempo de expiración
            const decoded = jwt.decode(token);
            const now = Math.floor(Date.now() / 1000);
            const ttl = decoded.exp - now; // Time-To-Live restante en segundos

            // 1. Agregar el token a la Lista Negra (Blacklist) de Redis
            if (ttl > 0) {
                // La clave será el token mismo, el valor puede ser un marcador, y la expiración es el TTL restante.
                await redisClient.set(`blacklist:${token}`, 'true', { EX: ttl });
                
                // 2. Opcional: Eliminar el caché del perfil para forzar una recarga
                await redisClient.del(`user:${decoded.id}`);
            }
        }
        
        res.status(200).json({ message: 'Cierre de sesión exitoso. Token invalidado.' });
    } catch (error) {
        // Ignoramos errores de decodificación o Redis, simplemente cerramos la sesión del lado del cliente
        res.status(200).json({ message: 'Cierre de sesión exitoso.' });
    }
};