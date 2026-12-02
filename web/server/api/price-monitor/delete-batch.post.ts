import { deleteTasksHandler } from '../../tasks/engine/handlers'
import { priceService } from '../../tasks/kinds'

export default deleteTasksHandler(priceService)
