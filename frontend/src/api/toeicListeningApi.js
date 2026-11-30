import axiosInstance from './axiosConfig.js';
import { API_BASE_URL } from './apiBaseUrl.js';

const API_ORIGIN = API_BASE_URL.replace(/\/api\/v1\/?$/, '');

export const toeicListeningApi = {
  list: async (part) => {
    const response = await axiosInstance.get('/toeic-listening', {
      params: part ? { part } : undefined,
    });
    return response.data;
  },
  getByDay: async (dayNumber) => {
    const response = await axiosInstance.get(`/toeic-listening/${dayNumber}`);
    return response.data;
  },
  getAudioToken: async (dayNumber) => {
    const response = await axiosInstance.get(`/toeic-listening/${dayNumber}/audio-token`);
    return response.data;
  },
  streamUrl: (streamPath) => `${API_ORIGIN}${streamPath}`,
  complete: async (dayNumber) => {
    const response = await axiosInstance.post(`/toeic-listening/${dayNumber}/complete`);
    return response.data;
  },
};
