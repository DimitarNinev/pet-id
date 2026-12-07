import { Pipe, PipeTransform } from '@angular/core';
import { formatPetAge } from '../utils/pet-age';

/** {{ pet.dateOfBirth | petAge }} → "9 години" или null */
@Pipe({
  name: 'petAge',
  standalone: true,
})
export class PetAgePipe implements PipeTransform {
  /**
 * {{ dob | petAge }}        → "9 години"
 * {{ dob | petAge:'full' }} → "9 г. и 8 м."
 */
  transform(
    dateOfBirth: string | null | undefined,
    format: 'short' | 'full' = 'short',
  ): string | null {
    return formatPetAge(dateOfBirth, format === 'full');
  }
}