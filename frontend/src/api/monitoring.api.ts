import { http } from './http'

export interface MonitoringGroup {
  id: string
  codigo: string
  descripcion: string | null
  estudiantes: string | number
}

export interface MonitoringSession {
  id: string
  hora_inicio: string
  hora_fin: string | null
  activa: boolean
  estudiante_uid: string
  estudiante: string
  grupos: string[]
  hostname: string
  ip_address: string | null
  laboratorio: string
  equipo_id?: string
  mesh_agent_id?: string | null
  kvm_disponible?: boolean
}

export interface MonitoringOverview {
  grupos: MonitoringGroup[]
  sesiones: MonitoringSession[]
}

export interface KvmAccess {
  url: string
  nodeid: string
  hostname: string
  estudiante: string
  cifrado: boolean
}

export const monitoringApi = {
  async overview(): Promise<MonitoringOverview> {
    const { data } = await http.get('/monitoring/overview')
    return data.data
  },

  async sessions(): Promise<MonitoringSession[]> {
    const { data } = await http.get('/monitoring/sessions')
    return data.data
  },

  /** Autoriza el KVM y devuelve la URL nativa de MeshCentral (HU-COM-10). */
  async kvm(sesionId: string): Promise<KvmAccess> {
    const { data } = await http.post(`/monitoring/sessions/${sesionId}/kvm`)
    return data.data
  },
}
